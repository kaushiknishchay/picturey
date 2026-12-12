import {
  AutoProcessor,
  RawImage,
  Sam2Model,
  SamModel,
  Tensor,
  env,
} from '@huggingface/transformers';
import type {
  ModelConfig,
  PromptBox,
  PromptPoint,
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from '../types/editor';

// Always fetch from Hugging Face Hub and let the browser Cache API / Service Worker cache it
env.allowLocalModels = false;
// Silence benign ONNX Runtime constant-folding warnings in console
if (env.backends?.onnx) {
  (env.backends.onnx as { logLevel?: string }).logLevel = 'error';
}

let activeModel: SamModel | Sam2Model | null = null;
let activeProcessor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>> | null =
  null;

// Cached per-image state
let currentImageId: string | null = null;
let currentEmbeddings: Record<string, Tensor> | null = null;
let origWidth = 0;
let origHeight = 0;
let reshapedWidth = 1024;
let reshapedHeight = 1024;
let inputSize = 1024;

function postMsg(msg: WorkerOutboundMessage, transfer?: Transferable[]) {
  if (transfer && transfer.length > 0) {
    self.postMessage(msg, { transfer });
  } else {
    self.postMessage(msg);
  }
}

function disposeTensorRecord(record: Record<string, Tensor> | null) {
  if (!record) return;
  for (const key of Object.keys(record)) {
    const t = record[key] as Tensor & { dispose?: () => void };
    if (t && typeof t.dispose === 'function') {
      try {
        t.dispose();
      } catch {
        // ignore disposal errors
      }
    }
  }
}

async function initModel(config: ModelConfig) {
  disposeTensorRecord(currentEmbeddings);
  currentEmbeddings = null;
  currentImageId = null;

  // Dispose previous model if switching
  if (activeModel) {
    try {
      await activeModel.dispose();
    } catch {
      // ignore disposal errors
    }
  }
  activeModel = null;
  activeProcessor = null;

  let lastProgressEmit = 0;
  let maxOverallPct = 0;
  const fileMap = new Map<
    string,
    { loaded: number; total: number; progress: number; done: boolean }
  >();

  const progressCallback = (info: {
    status: string;
    file?: string;
    progress?: number;
    loaded?: number;
    total?: number;
  }) => {
    const fileKey = info.file || 'model';
    const existing = fileMap.get(fileKey) ?? {
      loaded: 0,
      total: 0,
      progress: 0,
      done: false,
    };

    if (info.status === 'done') {
      existing.done = true;
      existing.progress = 100;
      if (existing.total > 0) existing.loaded = existing.total;
    } else if (info.status === 'progress') {
      if (typeof info.loaded === 'number') existing.loaded = info.loaded;
      if (typeof info.total === 'number' && info.total > 0) {
        existing.total = info.total;
      }
      if (typeof info.progress === 'number') {
        existing.progress = Math.min(100, Math.max(0, info.progress));
      } else if (existing.total > 0) {
        existing.progress = Math.min(
          100,
          Math.round((existing.loaded / existing.total) * 100)
        );
      }
    }
    fileMap.set(fileKey, existing);

    // Compute aggregate byte-weighted progress across all tracked files
    let totalBytes = 0;
    let loadedBytes = 0;
    let pctSum = 0;
    let pctCount = 0;
    for (const entry of fileMap.values()) {
      if (entry.total > 0) {
        totalBytes += entry.total;
        loadedBytes += entry.done ? entry.total : entry.loaded;
      }
      pctSum += entry.progress;
      pctCount++;
    }

    const rawOverall =
      totalBytes > 0
        ? (loadedBytes / totalBytes) * 100
        : pctCount > 0
          ? pctSum / pctCount
          : 0;
    // Keep overall progress monotonic unless all files are done
    const allDone =
      fileMap.size > 0 && Array.from(fileMap.values()).every((e) => e.done);
    const overallPct = allDone
      ? 100
      : Math.max(maxOverallPct, Math.min(99, Math.round(rawOverall)));
    maxOverallPct = overallPct;

    const now = performance.now();
    const isTerminal = info.status === 'done' || info.status === 'ready';
    if (!isTerminal && now - lastProgressEmit < 100) {
      return;
    }
    lastProgressEmit = now;

    const files = Array.from(fileMap.entries()).map(([f, e]) => ({
      file: f.split('/').pop() || f,
      progress: Math.round(e.progress),
      done: e.done,
    }));

    postMsg({
      type: 'MODEL_PROGRESS',
      progress: {
        status: info.status,
        file: info.file,
        progress: overallPct,
        loaded: totalBytes > 0 ? loadedBytes : undefined,
        total: totalBytes > 0 ? totalBytes : undefined,
        files,
      },
    });
  };

  let resolvedConfig = { ...config };

  try {
    activeProcessor = await AutoProcessor.from_pretrained(resolvedConfig.modelId, {
      progress_callback: progressCallback,
    });

    const loadModel = async (cfg: ModelConfig): Promise<SamModel | Sam2Model> => {
      const opts = {
        dtype: cfg.dtype,
        device: cfg.device,
        progress_callback: progressCallback,
        session_options: { logSeverityLevel: 3 as const },
      };
      if (cfg.tier === 'hd') {
        return (await Sam2Model.from_pretrained(cfg.modelId, opts)) as Sam2Model;
      }
      return (await SamModel.from_pretrained(cfg.modelId, opts)) as SamModel;
    };

    try {
      activeModel = await loadModel(resolvedConfig);
    } catch (webgpuErr) {
      if (resolvedConfig.device === 'webgpu') {
        console.warn('WebGPU initialization failed, falling back to WASM:', webgpuErr);
        resolvedConfig = {
          ...resolvedConfig,
          device: 'wasm',
          dtype: resolvedConfig.tier === 'lite' ? 'q8' : 'fp32',
        };
        activeModel = await loadModel(resolvedConfig);
      } else {
        throw webgpuErr;
      }
    }

    postMsg({ type: 'MODEL_READY', config: resolvedConfig });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postMsg({
      type: 'ERROR',
      category: 'model_load',
      message: `Failed to load AI model (${resolvedConfig.modelId}): ${message}`,
      fatal: true,
    });
  }
}

async function encodeImage(bitmap: ImageBitmap, imageId: string) {
  if (!activeModel || !activeProcessor) {
    bitmap.close();
    postMsg({
      type: 'ERROR',
      category: 'model_load',
      message: 'AI model is not ready yet.',
    });
    return;
  }

  try {
    origWidth = bitmap.width;
    origHeight = bitmap.height;

    // Cap encoder input to 2048px max dimension to prevent OOM/WebGPU texture errors
    // on high-megapixel photos. Native dimensions are preserved for mask upsampling & export.
    const maxEncoderDim = 2048;
    const encScale = Math.min(1, maxEncoderDim / Math.max(origWidth, origHeight));
    const encW = Math.max(1, Math.round(origWidth * encScale));
    const encH = Math.max(1, Math.round(origHeight * encScale));

    const offscreen = new OffscreenCanvas(encW, encH);
    const ctx = offscreen.getContext('2d');
    if (!ctx) {
      bitmap.close();
      postMsg({
        type: 'ERROR',
        category: 'image_encode',
        message: 'OffscreenCanvas 2D context unavailable.',
      });
      return;
    }
    ctx.drawImage(bitmap, 0, 0, encW, encH);
    bitmap.close();
    const imageData = ctx.getImageData(0, 0, encW, encH);

    const rawImage = new RawImage(
      new Uint8ClampedArray(imageData.data),
      encW,
      encH,
      4
    ).rgb();

    const inputs = await activeProcessor(rawImage);
    const pixelValues: Tensor = inputs.pixel_values;

    // Extract inputSize & reshaped_input_sizes
    const pvDims = pixelValues.dims; // [1, 3, H, W]
    inputSize = pvDims[pvDims.length - 1] ?? 1024;

    if (inputs.reshaped_input_sizes && inputs.reshaped_input_sizes.length > 0) {
      const reshaped = inputs.reshaped_input_sizes[0];
      reshapedHeight = Number(reshaped[0]);
      reshapedWidth = Number(reshaped[1]);
    } else {
      const scale = inputSize / Math.max(origWidth, origHeight);
      reshapedWidth = Math.round(origWidth * scale);
      reshapedHeight = Math.round(origHeight * scale);
    }

    // Dispose previous image embeddings before computing new ones (frees WebGPU VRAM)
    disposeTensorRecord(currentEmbeddings);
    currentEmbeddings = null;

    currentEmbeddings = await activeModel.get_image_embeddings({
      pixel_values: pixelValues,
    });
    const pvDispose = (pixelValues as Tensor & { dispose?: () => void }).dispose;
    if (typeof pvDispose === 'function') {
      try {
        pvDispose.call(pixelValues);
      } catch {
        // ignore
      }
    }
    currentImageId = imageId;

    postMsg({
      type: 'EMBEDDING_READY',
      imageId,
      reshapedWidth,
      reshapedHeight,
      inputSize,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postMsg({
      type: 'ERROR',
      category: 'image_encode',
      message: `Image encoding failed: ${message}`,
    });
  }
}

async function decodePrompt(
  imageId: string,
  points: PromptPoint[],
  box: PromptBox | null,
  requestId: number,
  isHover = false
) {
  if (!activeModel || !currentEmbeddings || currentImageId !== imageId) {
    return;
  }
  if (points.length === 0 && !box) {
    return;
  }

  try {
    const scaleX = reshapedWidth / origWidth;
    const scaleY = reshapedHeight / origHeight;

    const modelInputs: Record<string, Tensor> = {
      ...currentEmbeddings,
    };

    if (points.length > 0) {
      const ptCoords = new Float32Array(points.length * 2);
      const ptLabels = new BigInt64Array(points.length);
      for (let i = 0; i < points.length; i++) {
        ptCoords[i * 2] = points[i].x * scaleX;
        ptCoords[i * 2 + 1] = points[i].y * scaleY;
        ptLabels[i] = BigInt(points[i].label);
      }
      modelInputs.input_points = new Tensor('float32', ptCoords, [
        1,
        1,
        points.length,
        2,
      ]);
      modelInputs.input_labels = new Tensor('int64', ptLabels, [
        1,
        1,
        points.length,
      ]);
    }

    if (box) {
      const xMin = Math.min(box.x1, box.x2) * scaleX;
      const yMin = Math.min(box.y1, box.y2) * scaleY;
      const xMax = Math.max(box.x1, box.x2) * scaleX;
      const yMax = Math.max(box.y1, box.y2) * scaleY;
      const boxData = new Float32Array([xMin, yMin, xMax, yMax]);
      modelInputs.input_boxes = new Tensor('float32', boxData, [1, 1, 4]);
    }

    const outputs = await activeModel.forward(modelInputs as never);
    const predMasks: Tensor = outputs.pred_masks;
    const iouScoresTensor: Tensor = outputs.iou_scores;

    // pred_masks shape is typically [1, 1, 3, 256, 256] or [1, 3, 256, 256]
    const dims = predMasks.dims;
    const maskHeight = dims[dims.length - 2] ?? 256;
    const maskWidth = dims[dims.length - 1] ?? 256;
    const numMasks = dims[dims.length - 3] ?? 3;

    const rawLogits = predMasks.data as Float32Array;
    const expectedLen = Math.min(numMasks, 3) * maskHeight * maskWidth;
    const logitsCopy = new Float32Array(3 * maskHeight * maskWidth);
    logitsCopy.set(rawLogits.subarray(0, expectedLen));

    const iouData = iouScoresTensor.data as Float32Array;
    const iouScores: [number, number, number] = [
      iouData[0] ?? 0,
      iouData[1] ?? 0,
      iouData[2] ?? 0,
    ];

    // Dispose temporary prompt & output tensors immediately
    if (modelInputs.input_points) {
      (modelInputs.input_points as Tensor & { dispose?: () => void }).dispose?.();
    }
    if (modelInputs.input_labels) {
      (modelInputs.input_labels as Tensor & { dispose?: () => void }).dispose?.();
    }
    if (modelInputs.input_boxes) {
      (modelInputs.input_boxes as Tensor & { dispose?: () => void }).dispose?.();
    }
    disposeTensorRecord(outputs as Record<string, Tensor>);

    postMsg(
      {
        type: 'MASK_RESULT',
        imageId,
        requestId,
        isHover,
        logits: logitsCopy,
        maskWidth,
        maskHeight,
        reshapedWidth,
        reshapedHeight,
        inputSize,
        iouScores,
      },
      [logitsCopy.buffer]
    );
  } catch (err) {
    // Do not spam errors on hover
    if (!isHover) {
      const message = err instanceof Error ? err.message : String(err);
      postMsg({
        type: 'ERROR',
        message: `Mask decoding failed: ${message}`,
      });
    }
  }
}

self.onmessage = async (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'INIT_MODEL':
      await initModel(msg.config);
      break;
    case 'ENCODE_IMAGE':
      await encodeImage(msg.bitmap, msg.imageId);
      break;
    case 'DECODE_PROMPT':
      await decodePrompt(
        msg.imageId,
        msg.points,
        msg.box,
        msg.requestId,
        msg.isHover
      );
      break;
  }
};
