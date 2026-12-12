import { create } from 'zustand';
import {
  applyPolygonConstraint,
  composeFinalAlpha,
  computeMaskBoundingBox,
  rasterizePolygonMask,
  selectBestPolygonMaskIndex,
  selectWholeObjectMaskIndex,
  sortMasksByArea,
  upscaleManualDelta,
  upsampleSamLogitsToNative,
} from '../engine/maskProcessor';
import {
  renderStyledCutout,
  scaleStyleSettings,
} from '../engine/compositor';
import { HistoryManager, type HistorySnapshot } from '../engine/historyManager';
import type {
  ActiveTool,
  AppError,
  BackgroundSettings,
  CutoutItem,
  DeviceCapabilities,
  DropShadowSettings,
  EdgeRefineSettings,
  EditorMode,
  ErrorCategory,
  ModelConfig,
  ModelProgress,
  ModelTier,
  OutlineSettings,
  PromptBox,
  PromptPoint,
  RawSamMasks,
  SceneAspectPreset,
  SceneLayer,
  SceneTextLayer,
  StyleSettings,
  WorkerInboundMessage,
  WorkerOutboundMessage,
  WorkerStatus,
} from '../types/editor';
import {
  detectDeviceCapabilities,
  getSavedModelTier,
  resolveModelConfig,
  saveModelTier,
} from '../utils/deviceCapabilities';
import { decodeImageFileToBitmap } from '../utils/imageLoader';

const history = new HistoryManager();
const MAX_WORK_DIM = 1440;
const ONBOARDED_KEY = 'picturey_onboarded';

function getInitialOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY) === '1';
  } catch {
    return false;
  }
}

export const DEFAULT_STYLE: StyleSettings = {
  edgeRefine: {
    expandContract: 0,
    feather: 0,
    decontaminate: 0,
  },
  outline: {
    enabled: false,
    width: 12,
    color: '#ffffff',
    position: 'outside',
  },
  background: {
    type: 'transparent',
    solidColor: '#0f172a',
    gradient: {
      type: 'linear',
      color1: '#3b82f6',
      color2: '#8b5cf6',
      angle: 135,
    },
    customImageUrl: null,
    customImageBitmap: null,
    blurRadius: 16,
  },
  shadow: {
    enabled: false,
    offsetX: 0,
    offsetY: 12,
    blur: 24,
    color: '#000000',
    opacity: 0.45,
  },
};

let workerInstance: Worker | null = null;
let decodeRequestCounter = 0;
let latestHoverRequestId = 0;
let latestClickRequestId = 0;

function buildFriendlyError(
  category: ErrorCategory,
  rawMessage: string
): AppError {
  if (category === 'image_decode') {
    return {
      category,
      title: "Couldn't open that image",
      message:
        'This file may be corrupted, incomplete, or in an unsupported variant (such as 10-bit RAW/HEIC). Try exporting it as PNG or JPG, or pick another photo.',
      technicalDetails: rawMessage,
    };
  }
  if (category === 'model_load') {
    const isOffline =
      typeof navigator !== 'undefined' && !navigator.onLine;
    return {
      category,
      title: isOffline
        ? 'Offline — AI model not cached yet'
        : "Couldn't load the AI segmentation model",
      message: isOffline
        ? 'You appear to be offline and this AI model has not been downloaded yet. Connect to the internet once to cache it, or switch to the Lite model.'
        : 'The AI model failed to download or initialize on your device. You can retry, switch to the lighter Lite model, or run in compatibility (CPU/WASM) mode.',
      technicalDetails: rawMessage,
    };
  }
  if (category === 'image_encode') {
    return {
      category,
      title: 'Could not analyze image automatically',
      message:
        'Your device ran into a graphics or memory limit while scanning this photo for AI selection. You can retry, switch to the Lite model, or edit manually with the Brush tool.',
      technicalDetails: rawMessage,
    };
  }
  return {
    category,
    title: 'Something went wrong',
    message:
      'An unexpected error occurred while processing your image. You can retry or continue editing manually.',
    technicalDetails: rawMessage,
  };
}

interface EditorState {
  // Onboarding & Capabilities & Worker
  hasStarted: boolean;
  capabilities: DeviceCapabilities | null;
  requestedTier: ModelTier;
  activeModelConfig: ModelConfig | null;
  workerStatus: WorkerStatus;
  modelProgress: ModelProgress | null;
  appError: AppError | null;

  // Source Image (native + fast working proxy)
  imageId: string | null;
  fileName: string;
  sourceBitmap: ImageBitmap | null;
  workBitmap: ImageBitmap | null;
  imageWidth: number;
  imageHeight: number;
  workWidth: number;
  workHeight: number;
  embeddingReady: boolean;
  isDecodingFile: boolean;

  // Mode & Tools
  mode: EditorMode;
  activeTool: ActiveTool;
  pointLabelMode: 1 | 0;
  brushSize: number;
  brushHardness: number;
  magicTolerance: number;
  inspectorOpen: boolean;
  exportModalOpen: boolean;
  batchModalOpen: boolean;
  eyedropperTarget: 'outline' | 'solid_bg' | 'shadow' | null;

  // Segmentation State
  promptPoints: PromptPoint[];
  promptBox: PromptBox | null;
  promptPolygon: { x: number; y: number }[] | null;
  granularity: 0 | 1 | 2;
  rawMasks: RawSamMasks | null;
  committedAiAlpha: Uint8ClampedArray | null;
  lastPointLabel: 0 | 1;
  hoverAlpha: Uint8ClampedArray | null;
  aiAlpha: Uint8ClampedArray | null;
  manualDelta: Int16Array | null;
  finalAlpha: Uint8ClampedArray | null;
  maskVersion: number;

  // History flags
  canUndo: boolean;
  canRedo: boolean;

  // Styling
  style: StyleSettings;

  // Cutout Tray
  cutouts: CutoutItem[];

  // Scene Composer
  sceneAspect: SceneAspectPreset;
  sceneLayers: SceneLayer[];
  selectedLayerId: string | null;
  sceneTextLayers: SceneTextLayer[];
  selectedTextLayerId: string | null;

  // Actions
  startApp: () => Promise<void>;
  initApp: () => Promise<void>;
  setModelTier: (tier: ModelTier) => void;
  clearError: () => void;
  retryModelLoad: () => void;
  retryEncodeImage: () => void;
  switchToWasmFallback: () => void;
  enableManualBrushMode: () => void;
  loadImageFile: (file: File) => Promise<void>;
  setMode: (mode: EditorMode) => void;
  setActiveTool: (tool: ActiveTool) => void;
  setPointLabelMode: (label: 1 | 0) => void;
  setBrushSize: (size: number) => void;
  setBrushHardness: (hardness: number) => void;
  setMagicTolerance: (tol: number) => void;
  setInspectorOpen: (open: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  setBatchModalOpen: (open: boolean) => void;
  setEyedropperTarget: (target: 'outline' | 'solid_bg' | 'shadow' | null) => void;

  // Prompting & Masking
  addPromptPoint: (point: PromptPoint) => void;
  setPromptBox: (box: PromptBox | null) => void;
  setPromptPolygon: (polygon: { x: number; y: number }[] | null) => void;
  autoSelectSubject: () => void;
  invertMask: () => void;
  requestHoverPreview: (x: number, y: number) => void;
  clearHoverPreview: () => void;
  cycleGranularity: () => void;
  setGranularity: (g: 0 | 1 | 2) => void;
  pushHistorySnapshot: () => void;
  commitManualDelta: (delta: Int16Array) => void;
  resetManualEdits: () => void;
  clearSelection: () => void;
  undo: () => void;
  redo: () => void;

  // Styling
  updateEdgeRefine: (patch: Partial<EdgeRefineSettings>) => void;
  updateOutline: (patch: Partial<OutlineSettings>) => void;
  updateBackground: (patch: Partial<BackgroundSettings>) => void;
  updateShadow: (patch: Partial<DropShadowSettings>) => void;

  // Cutouts & Export
  getNativeExportData: () => {
    alpha: Uint8ClampedArray;
    style: StyleSettings;
  } | null;
  saveCurrentCutoutToTray: () => Promise<void>;
  loadCutoutForEdit: (id: string) => void;
  removeCutout: (id: string) => void;

  // Scene Composer
  setSceneAspect: (aspect: SceneAspectPreset) => void;
  addCutoutToScene: (cutoutId: string) => void;
  updateSceneLayer: (id: string, patch: Partial<SceneLayer>) => void;
  selectSceneLayer: (id: string | null) => void;
  bringLayerForward: (id: string) => void;
  sendLayerBackward: (id: string) => void;
  removeSceneLayer: (id: string) => void;
  addSceneTextLayer: (text?: string) => void;
  updateSceneTextLayer: (id: string, patch: Partial<SceneTextLayer>) => void;
  selectSceneTextLayer: (id: string | null) => void;
  removeSceneTextLayer: (id: string) => void;
}

function createWorker(
  onMessage: (msg: WorkerOutboundMessage) => void
): Worker {
  if (workerInstance) {
    workerInstance.terminate();
  }
  const w = new Worker(
    new URL('../workers/segmentation.worker.ts', import.meta.url),
    { type: 'module' }
  );
  w.onmessage = (e: MessageEvent<WorkerOutboundMessage>) => onMessage(e.data);
  w.onerror = (err) => {
    onMessage({
      type: 'ERROR',
      message: err.message || 'Segmentation worker crashed',
      fatal: true,
    });
  };
  workerInstance = w;
  return w;
}

function postToWorker(msg: WorkerInboundMessage, transfer?: Transferable[]) {
  if (transfer && transfer.length > 0) {
    workerInstance?.postMessage(msg, transfer);
  } else {
    workerInstance?.postMessage(msg);
  }
}

function recomputeFinalAlpha(state: {
  aiAlpha: Uint8ClampedArray | null;
  manualDelta: Int16Array | null;
  workWidth: number;
  workHeight: number;
  style: StyleSettings;
}): Uint8ClampedArray | null {
  if (!state.aiAlpha && !state.manualDelta) return null;
  if (state.workWidth === 0 || state.workHeight === 0) return null;
  return composeFinalAlpha(
    state.aiAlpha,
    state.manualDelta,
    state.workWidth,
    state.workHeight,
    state.style.edgeRefine.expandContract,
    state.style.edgeRefine.feather
  );
}

function compositeClickMask(
  committed: Uint8ClampedArray | null,
  clickMask: Uint8ClampedArray,
  label: 0 | 1
): Uint8ClampedArray {
  if (!committed) return clickMask;
  const out = new Uint8ClampedArray(committed.length);
  if (label === 1) {
    for (let i = 0; i < out.length; i++) {
      out[i] = committed[i] > clickMask[i] ? committed[i] : clickMask[i];
    }
  } else {
    for (let i = 0; i < out.length; i++) {
      const v = committed[i] - clickMask[i];
      out[i] = v > 0 ? v : 0;
    }
  }
  return out;
}

function snapshotFromState(s: EditorState): HistorySnapshot {
  return {
    promptPoints: s.promptPoints,
    promptBox: s.promptBox,
    granularity: s.granularity,
    rawMasks: s.rawMasks,
    committedAiAlpha: s.committedAiAlpha,
    lastPointLabel: s.lastPointLabel,
    aiAlpha: s.aiAlpha,
    manualDelta: s.manualDelta,
  };
}

export const useEditorStore = create<EditorState>((set, get) => {
  const handleWorkerMessage = (msg: WorkerOutboundMessage) => {
    const state = get();
    switch (msg.type) {
      case 'MODEL_PROGRESS':
        set({ modelProgress: msg.progress, workerStatus: 'loading_model' });
        break;
      case 'MODEL_READY':
        set({
          activeModelConfig: msg.config,
          workerStatus: state.sourceBitmap ? 'encoding' : 'model_ready',
          modelProgress: null,
          appError: null,
        });
        // If an image is already loaded (e.g. user switched model), re-encode it
        if (state.workBitmap && state.imageId) {
          const imgId = state.imageId;
          void createImageBitmap(state.workBitmap).then((workerBitmap) => {
            postToWorker(
              {
                type: 'ENCODE_IMAGE',
                bitmap: workerBitmap,
                imageId: imgId,
              },
              [workerBitmap]
            );
          });
        }
        break;
      case 'EMBEDDING_READY':
        if (msg.imageId === state.imageId) {
          set({ embeddingReady: true, workerStatus: 'ready' });
        }
        break;
      case 'MASK_RESULT': {
        if (msg.imageId !== state.imageId) return;

        const raw: RawSamMasks = sortMasksByArea({
          logits: msg.logits,
          maskWidth: msg.maskWidth,
          maskHeight: msg.maskHeight,
          reshapedWidth: msg.reshapedWidth,
          reshapedHeight: msg.reshapedHeight,
          inputSize: msg.inputSize,
          iouScores: msg.iouScores,
        });

        if (msg.isHover) {
          if (msg.requestId < latestHoverRequestId) return;
          const gran =
            state.promptPoints.length > 0 || state.rawMasks
              ? state.granularity
              : selectWholeObjectMaskIndex(raw);
          let hoverMask = upsampleSamLogitsToNative(
            raw,
            gran,
            state.workWidth,
            state.workHeight
          );
          if (state.promptPolygon && state.promptPolygon.length >= 3) {
            const polyMask = rasterizePolygonMask(
              state.promptPolygon,
              state.workWidth,
              state.workHeight
            );
            hoverMask = applyPolygonConstraint(hoverMask, polyMask);
          }
          set({ hoverAlpha: hoverMask });
        } else {
          if (msg.requestId < latestClickRequestId) return;
          // Pick whole-object mask on first prompt, or keep user's chosen granularity
          let gran = state.granularity;
          if (state.promptPolygon && state.promptPolygon.length >= 3) {
            gran = selectBestPolygonMaskIndex(
              raw,
              state.promptPolygon,
              state.workWidth,
              state.workHeight
            );
          } else {
            gran = selectWholeObjectMaskIndex(raw);
          }
          let clickAlpha = upsampleSamLogitsToNative(
            raw,
            gran,
            state.workWidth,
            state.workHeight
          );
          if (state.promptPolygon && state.promptPolygon.length >= 3) {
            const polyMask = rasterizePolygonMask(
              state.promptPolygon,
              state.workWidth,
              state.workHeight
            );
            const constrained = applyPolygonConstraint(clickAlpha, polyMask);
            let nonZero = 0;
            for (let i = 0; i < constrained.length; i++) {
              if (constrained[i] > 20) {
                nonZero++;
                if (nonZero >= 16) break;
              }
            }
            clickAlpha = nonZero >= 16 ? constrained : polyMask;
          }
          const aiAlpha = compositeClickMask(
            state.committedAiAlpha,
            clickAlpha,
            state.lastPointLabel
          );
          const finalAlpha = recomputeFinalAlpha({
            aiAlpha,
            manualDelta: state.manualDelta,
            workWidth: state.workWidth,
            workHeight: state.workHeight,
            style: state.style,
          });
          set((prev) => ({
            rawMasks: raw,
            granularity: gran,
            aiAlpha,
            finalAlpha,
            hoverAlpha: null,
            workerStatus: 'ready',
            maskVersion: prev.maskVersion + 1,
          }));
        }
        break;
      }
      case 'ERROR':
        set({
          appError: buildFriendlyError(
            msg.category ?? 'unknown',
            msg.message
          ),
          workerStatus: msg.fatal ? 'error' : 'ready',
        });
        break;
    }
  };

  const launchWorkerWithTier = (
    tier: ModelTier,
    caps: DeviceCapabilities
  ) => {
    const config = resolveModelConfig(tier, caps);
    set({
      requestedTier: tier,
      activeModelConfig: config,
      workerStatus: 'loading_model',
      appError: null,
      embeddingReady: false,
    });
    createWorker(handleWorkerMessage);
    postToWorker({ type: 'INIT_MODEL', config });
  };

  return {
    hasStarted: getInitialOnboarded(),
    capabilities: null,
    requestedTier: getSavedModelTier(),
    activeModelConfig: null,
    workerStatus: 'idle',
    modelProgress: null,
    appError: null,

    imageId: null,
    fileName: '',
    sourceBitmap: null,
    workBitmap: null,
    imageWidth: 0,
    imageHeight: 0,
    workWidth: 0,
    workHeight: 0,
    embeddingReady: false,
    isDecodingFile: false,

    mode: 'extract',
    activeTool: 'smart_click',
    pointLabelMode: 1,
    brushSize: 28,
    brushHardness: 80,
    magicTolerance: 28,
    inspectorOpen: false,
    exportModalOpen: false,
    batchModalOpen: false,
    eyedropperTarget: null,

    promptPoints: [],
    promptBox: null,
    promptPolygon: null,
    granularity: 2,
    rawMasks: null,
    committedAiAlpha: null,
    lastPointLabel: 1,
    hoverAlpha: null,
    aiAlpha: null,
    manualDelta: null,
    finalAlpha: null,
    maskVersion: 0,

    canUndo: false,
    canRedo: false,

    style: DEFAULT_STYLE,
    cutouts: [],
    sceneAspect: 'original',
    sceneLayers: [],
    selectedLayerId: null,
    sceneTextLayers: [],
    selectedTextLayerId: null,

    startApp: async () => {
      try {
        localStorage.setItem(ONBOARDED_KEY, '1');
      } catch {
        // ignore storage errors
      }
      set({ hasStarted: true });
      await get().initApp();
    },

    initApp: async () => {
      if (workerInstance) return;
      const caps = await detectDeviceCapabilities();
      const savedTier = getSavedModelTier();
      set({ capabilities: caps });
      launchWorkerWithTier(savedTier, caps);
    },

    setModelTier: (tier) => {
      saveModelTier(tier);
      const caps = get().capabilities;
      if (caps) {
        launchWorkerWithTier(tier, caps);
      }
    },

    clearError: () => set({ appError: null }),

    retryModelLoad: () => {
      const { requestedTier, capabilities } = get();
      if (capabilities) {
        launchWorkerWithTier(requestedTier, capabilities);
      }
    },

    retryEncodeImage: () => {
      const { workBitmap, imageId } = get();
      if (!workBitmap || !imageId) return;
      set({ appError: null, workerStatus: 'encoding', embeddingReady: false });
      void createImageBitmap(workBitmap).then((workerBitmap) => {
        postToWorker(
          { type: 'ENCODE_IMAGE', bitmap: workerBitmap, imageId },
          [workerBitmap]
        );
      });
    },

    switchToWasmFallback: () => {
      const { requestedTier, capabilities } = get();
      if (!capabilities) return;
      const wasmCaps: DeviceCapabilities = {
        ...capabilities,
        hasWebGPU: false,
        recommendedDevice: 'wasm',
      };
      set({ capabilities: wasmCaps });
      launchWorkerWithTier(requestedTier, wasmCaps);
    },

    enableManualBrushMode: () => {
      const { workWidth, workHeight } = get();
      const len = workWidth * workHeight;
      const emptyMask = len > 0 ? new Uint8ClampedArray(len) : null;
      set({
        appError: null,
        activeTool: 'brush_restore',
        aiAlpha: emptyMask,
        finalAlpha: emptyMask,
        workerStatus: 'ready',
      });
    },

    loadImageFile: async (file) => {
      set({ isDecodingFile: true, appError: null });
      let bitmap: ImageBitmap;
      try {
        bitmap = await decodeImageFileToBitmap(file);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        set({
          isDecodingFile: false,
          appError: buildFriendlyError('image_decode', message),
        });
        return;
      }

      const prevState = get();
      if (prevState.sourceBitmap) {
        prevState.sourceBitmap.close();
      }
      if (
        prevState.workBitmap &&
        prevState.workBitmap !== prevState.sourceBitmap
      ) {
        prevState.workBitmap.close();
      }

      const imageId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const width = bitmap.width;
      const height = bitmap.height;
      const workScale = Math.min(1, MAX_WORK_DIM / Math.max(width, height));
      const workW = Math.max(1, Math.round(width * workScale));
      const workH = Math.max(1, Math.round(height * workScale));
      const workBitmap =
        workScale < 1
          ? await createImageBitmap(bitmap, {
              resizeWidth: workW,
              resizeHeight: workH,
              resizeQuality: 'high',
            })
          : bitmap;

      history.clear();
      set({
        isDecodingFile: false,
        imageId,
        fileName: file.name,
        sourceBitmap: bitmap,
        workBitmap,
        imageWidth: width,
        imageHeight: height,
        workWidth: workW,
        workHeight: workH,
        embeddingReady: false,
        workerStatus:
          get().workerStatus === 'loading_model' ? 'loading_model' : 'encoding',
        promptPoints: [],
        promptBox: null,
        promptPolygon: null,
        rawMasks: null,
        committedAiAlpha: null,
        lastPointLabel: 1,
        hoverAlpha: null,
        aiAlpha: null,
        manualDelta: null,
        finalAlpha: null,
        canUndo: false,
        canRedo: false,
        mode: 'extract',
      });

      if (get().workerStatus !== 'loading_model') {
        const workerBitmap = await createImageBitmap(workBitmap);
        postToWorker(
          { type: 'ENCODE_IMAGE', bitmap: workerBitmap, imageId },
          [workerBitmap]
        );
      }
    },

    setMode: (mode) => set({ mode }),
    setActiveTool: (activeTool) => set({ activeTool }),
    setPointLabelMode: (pointLabelMode) => set({ pointLabelMode }),
    setBrushSize: (brushSize) => set({ brushSize }),
    setBrushHardness: (brushHardness) => set({ brushHardness }),
    setMagicTolerance: (magicTolerance) => set({ magicTolerance }),
    setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
    setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
    setBatchModalOpen: (batchModalOpen) => set({ batchModalOpen }),
    setEyedropperTarget: (eyedropperTarget) => set({ eyedropperTarget }),

    pushHistorySnapshot: () => {
      const state = get();
      history.push(snapshotFromState(state));
      set({ canUndo: history.canUndo(), canRedo: history.canRedo() });
    },

    addPromptPoint: (point) => {
      const state = get();
      if (!state.embeddingReady || !state.imageId) return;

      history.push(snapshotFromState(state));
      const nextPoints = [...state.promptPoints, point];
      const reqId = ++decodeRequestCounter;
      latestClickRequestId = reqId;

      set({
        promptPoints: nextPoints,
        committedAiAlpha: state.aiAlpha,
        lastPointLabel: point.label,
        workerStatus: 'decoding',
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });

      // Decode this individual click as a positive point prompt so its
      // Part / Object / Full scope can be tuned independently and composited
      postToWorker({
        type: 'DECODE_PROMPT',
        imageId: state.imageId,
        points: [{ x: point.x, y: point.y, label: 1 }],
        box: state.promptBox,
        requestId: reqId,
        isHover: false,
      });
    },

    setPromptBox: (box) => {
      const state = get();
      if (!state.embeddingReady || !state.imageId || !box) return;

      history.push(snapshotFromState(state));
      const reqId = ++decodeRequestCounter;
      latestClickRequestId = reqId;

      set({
        promptBox: box,
        committedAiAlpha: state.aiAlpha,
        lastPointLabel: 1,
        workerStatus: 'decoding',
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });

      postToWorker({
        type: 'DECODE_PROMPT',
        imageId: state.imageId,
        points: [],
        box,
        requestId: reqId,
        isHover: false,
      });
    },

    setPromptPolygon: (polygon) => {
      const state = get();
      if (!state.embeddingReady || !state.imageId || !polygon || polygon.length < 3) {
        return;
      }

      history.push(snapshotFromState(state));
      const reqId = ++decodeRequestCounter;
      latestClickRequestId = reqId;

      let x1 = Infinity;
      let y1 = Infinity;
      let x2 = -Infinity;
      let y2 = -Infinity;
      for (const p of polygon) {
        if (p.x < x1) x1 = p.x;
        if (p.y < y1) y1 = p.y;
        if (p.x > x2) x2 = p.x;
        if (p.y > y2) y2 = p.y;
      }

      const box: PromptBox = { x1, y1, x2, y2 };

      set({
        promptPoints: [],
        promptBox: box,
        promptPolygon: polygon,
        committedAiAlpha: state.aiAlpha,
        lastPointLabel: 1,
        rawMasks: null,
        workerStatus: 'decoding',
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });

      postToWorker({
        type: 'DECODE_PROMPT',
        imageId: state.imageId,
        points: [],
        box,
        requestId: reqId,
        isHover: false,
      });
    },

    autoSelectSubject: () => {
      const state = get();
      if (!state.embeddingReady || !state.imageId || !state.workWidth || !state.workHeight) {
        return;
      }
      history.push(snapshotFromState(state));
      const reqId = ++decodeRequestCounter;
      latestClickRequestId = reqId;
      const centerPt: PromptPoint = {
        x: state.workWidth / 2,
        y: state.workHeight / 2,
        label: 1,
      };
      set({
        promptPoints: [centerPt],
        promptBox: null,
        promptPolygon: null,
        committedAiAlpha: null,
        lastPointLabel: 1,
        rawMasks: null,
        workerStatus: 'decoding',
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });
      postToWorker({
        type: 'DECODE_PROMPT',
        imageId: state.imageId,
        points: [centerPt],
        box: null,
        requestId: reqId,
        isHover: false,
      });
    },

    invertMask: () => {
      const state = get();
      if (!state.finalAlpha || state.workWidth === 0 || state.workHeight === 0) {
        return;
      }
      history.push(snapshotFromState(state));
      const len = state.workWidth * state.workHeight;
      const invertedAi = new Uint8ClampedArray(len);
      if (state.aiAlpha) {
        for (let i = 0; i < len; i++) {
          invertedAi[i] = 255 - state.aiAlpha[i];
        }
      } else {
        invertedAi.fill(255);
      }
      let invertedDelta: Int16Array | null = null;
      if (state.manualDelta) {
        invertedDelta = new Int16Array(len);
        for (let i = 0; i < len; i++) {
          invertedDelta[i] = -state.manualDelta[i];
        }
      }
      const finalAlpha = recomputeFinalAlpha({
        aiAlpha: invertedAi,
        manualDelta: invertedDelta,
        workWidth: state.workWidth,
        workHeight: state.workHeight,
        style: state.style,
      });
      set((prev) => ({
        aiAlpha: invertedAi,
        manualDelta: invertedDelta,
        finalAlpha,
        rawMasks: null,
        maskVersion: prev.maskVersion + 1,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      }));
    },

    requestHoverPreview: (x, y) => {
      const state = get();
      if (
        !state.embeddingReady ||
        !state.imageId ||
        state.activeTool !== 'smart_click'
      ) {
        return;
      }
      const reqId = ++decodeRequestCounter;
      latestHoverRequestId = reqId;
      postToWorker({
        type: 'DECODE_PROMPT',
        imageId: state.imageId,
        points: [{ x, y, label: 1 }],
        box: state.promptBox,
        requestId: reqId,
        isHover: true,
      });
    },

    clearHoverPreview: () => {
      latestHoverRequestId = ++decodeRequestCounter;
      if (get().hoverAlpha) {
        set({ hoverAlpha: null });
      }
    },

    cycleGranularity: () => {
      const state = get();
      const next = ((state.granularity + 1) % 3) as 0 | 1 | 2;
      state.setGranularity(next);
    },

    setGranularity: (granularity) => {
      const state = get();
      if (!state.rawMasks) {
        set({ granularity });
        return;
      }
      history.push(snapshotFromState(state));
      let clickAlpha = upsampleSamLogitsToNative(
        state.rawMasks,
        granularity,
        state.workWidth,
        state.workHeight
      );
      if (state.promptPolygon && state.promptPolygon.length >= 3) {
        const polyMask = rasterizePolygonMask(
          state.promptPolygon,
          state.workWidth,
          state.workHeight
        );
        clickAlpha = applyPolygonConstraint(clickAlpha, polyMask);
      }
      const aiAlpha = compositeClickMask(
        state.committedAiAlpha,
        clickAlpha,
        state.lastPointLabel
      );
      const finalAlpha = recomputeFinalAlpha({
        aiAlpha,
        manualDelta: state.manualDelta,
        workWidth: state.workWidth,
        workHeight: state.workHeight,
        style: state.style,
      });
      set((prev) => ({
        granularity,
        aiAlpha,
        finalAlpha,
        maskVersion: prev.maskVersion + 1,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      }));
    },

    commitManualDelta: (delta) => {
      const state = get();
      const finalAlpha = recomputeFinalAlpha({
        aiAlpha: state.aiAlpha,
        manualDelta: delta,
        workWidth: state.workWidth,
        workHeight: state.workHeight,
        style: state.style,
      });
      set((prev) => ({
        manualDelta: delta,
        finalAlpha,
        maskVersion: prev.maskVersion + 1,
      }));
    },

    resetManualEdits: () => {
      const state = get();
      if (!state.manualDelta) return;
      history.push(snapshotFromState(state));
      const finalAlpha = recomputeFinalAlpha({
        aiAlpha: state.aiAlpha,
        manualDelta: null,
        workWidth: state.workWidth,
        workHeight: state.workHeight,
        style: state.style,
      });
      set((prev) => ({
        manualDelta: null,
        finalAlpha,
        maskVersion: prev.maskVersion + 1,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      }));
    },

    clearSelection: () => {
      const state = get();
      if (
        state.promptPoints.length === 0 &&
        !state.promptBox &&
        !state.aiAlpha &&
        !state.manualDelta
      ) {
        return;
      }
      history.push(snapshotFromState(state));
      set((prev) => ({
        promptPoints: [],
        promptBox: null,
        promptPolygon: null,
        rawMasks: null,
        committedAiAlpha: null,
        lastPointLabel: 1,
        aiAlpha: null,
        manualDelta: null,
        finalAlpha: null,
        hoverAlpha: null,
        maskVersion: prev.maskVersion + 1,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      }));
    },

    undo: () => {
      const state = get();
      const restored = history.undo(snapshotFromState(state));
      if (!restored) return;
      const finalAlpha = recomputeFinalAlpha({
        aiAlpha: restored.aiAlpha,
        manualDelta: restored.manualDelta,
        workWidth: state.workWidth,
        workHeight: state.workHeight,
        style: state.style,
      });
      set((prev) => ({
        ...restored,
        finalAlpha,
        maskVersion: prev.maskVersion + 1,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      }));
    },

    redo: () => {
      const state = get();
      const restored = history.redo(snapshotFromState(state));
      if (!restored) return;
      const finalAlpha = recomputeFinalAlpha({
        aiAlpha: restored.aiAlpha,
        manualDelta: restored.manualDelta,
        workWidth: state.workWidth,
        workHeight: state.workHeight,
        style: state.style,
      });
      set((prev) => ({
        ...restored,
        finalAlpha,
        maskVersion: prev.maskVersion + 1,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      }));
    },

    updateEdgeRefine: (patch) => {
      const state = get();
      const nextStyle: StyleSettings = {
        ...state.style,
        edgeRefine: { ...state.style.edgeRefine, ...patch },
      };
      const finalAlpha = recomputeFinalAlpha({
        aiAlpha: state.aiAlpha,
        manualDelta: state.manualDelta,
        workWidth: state.workWidth,
        workHeight: state.workHeight,
        style: nextStyle,
      });
      set((prev) => ({
        style: nextStyle,
        finalAlpha,
        maskVersion: prev.maskVersion + 1,
      }));
    },

    updateOutline: (patch) =>
      set((state) => ({
        style: {
          ...state.style,
          outline: { ...state.style.outline, ...patch },
        },
      })),

    updateBackground: (patch) =>
      set((state) => {
        const prevBg = state.style.background;
        if (
          patch.customImageBitmap !== undefined &&
          prevBg.customImageBitmap &&
          prevBg.customImageBitmap !== patch.customImageBitmap
        ) {
          prevBg.customImageBitmap.close();
        }
        if (
          patch.customImageUrl !== undefined &&
          prevBg.customImageUrl &&
          prevBg.customImageUrl !== patch.customImageUrl
        ) {
          URL.revokeObjectURL(prevBg.customImageUrl);
        }
        return {
          style: {
            ...state.style,
            background: { ...prevBg, ...patch },
          },
        };
      }),

    updateShadow: (patch) =>
      set((state) => ({
        style: {
          ...state.style,
          shadow: { ...state.style.shadow, ...patch },
        },
      })),

    getNativeExportData: () => {
      const state = get();
      if (!state.sourceBitmap || !state.finalAlpha) return null;

      const {
        imageWidth,
        imageHeight,
        workWidth,
        workHeight,
        rawMasks,
        granularity,
        aiAlpha,
        manualDelta,
        finalAlpha,
        style,
      } = state;

      // Fast path if working resolution === native resolution
      if (workWidth === imageWidth && workHeight === imageHeight) {
        return { alpha: finalAlpha, style };
      }

      const exportScale = imageWidth / workWidth;
      const scaledStyle = scaleStyleSettings(style, exportScale);

      let nativeAiAlpha: Uint8ClampedArray | null = null;
      if (aiAlpha) {
        // Upscale the composite work-res AI mask (preserving all per-click Part/Object/Full choices)
        nativeAiAlpha = new Uint8ClampedArray(
          upscaleManualDelta(
            Int16Array.from(aiAlpha),
            workWidth,
            workHeight,
            imageWidth,
            imageHeight
          )
        );
      } else if (rawMasks) {
        nativeAiAlpha = upsampleSamLogitsToNative(
          rawMasks,
          granularity,
          imageWidth,
          imageHeight
        );
      }

      if (nativeAiAlpha && state.promptPolygon && state.promptPolygon.length >= 3) {
        const scaledPoly = state.promptPolygon.map((p) => ({
          x: p.x * exportScale,
          y: p.y * exportScale,
        }));
        const polyMask = rasterizePolygonMask(scaledPoly, imageWidth, imageHeight);
        nativeAiAlpha = applyPolygonConstraint(nativeAiAlpha, polyMask);
      }

      const nativeManualDelta = manualDelta
        ? upscaleManualDelta(
            manualDelta,
            workWidth,
            workHeight,
            imageWidth,
            imageHeight
          )
        : null;

      const nativeAlpha = composeFinalAlpha(
        nativeAiAlpha,
        nativeManualDelta,
        imageWidth,
        imageHeight,
        scaledStyle.edgeRefine.expandContract,
        scaledStyle.edgeRefine.feather
      );

      return { alpha: nativeAlpha, style: scaledStyle };
    },

    saveCurrentCutoutToTray: async () => {
      const state = get();
      const exportData = state.getNativeExportData();
      if (!state.sourceBitmap || !exportData) return;

      const { alpha: nativeAlpha, style: nativeStyle } = exportData;
      const bbox = computeMaskBoundingBox(
        nativeAlpha,
        state.imageWidth,
        state.imageHeight
      );
      if (!bbox) return;

      // Crop source bitmap to bbox at 1:1 native resolution
      const croppedBitmap = await createImageBitmap(
        state.sourceBitmap,
        bbox.x,
        bbox.y,
        bbox.width,
        bbox.height
      );

      // Extract cropped alpha mask
      const croppedAlpha = new Uint8ClampedArray(bbox.width * bbox.height);
      for (let y = 0; y < bbox.height; y++) {
        const srcStart = (bbox.y + y) * state.imageWidth + bbox.x;
        croppedAlpha.set(
          nativeAlpha.subarray(srcStart, srcStart + bbox.width),
          y * bbox.width
        );
      }

      // Generate small thumbnail URL for tray
      const previewStyle: StyleSettings = {
        ...nativeStyle,
        background: { ...DEFAULT_STYLE.background, type: 'transparent' },
      };
      const fullCutoutCanvas = renderStyledCutout(
        croppedBitmap,
        croppedAlpha,
        bbox.width,
        bbox.height,
        previewStyle
      );
      const thumbCanvas = document.createElement('canvas');
      const maxThumb = 140;
      const scale = Math.min(
        1,
        maxThumb / Math.max(fullCutoutCanvas.width, fullCutoutCanvas.height)
      );
      thumbCanvas.width = Math.max(1, Math.round(fullCutoutCanvas.width * scale));
      thumbCanvas.height = Math.max(
        1,
        Math.round(fullCutoutCanvas.height * scale)
      );
      const tCtx = thumbCanvas.getContext('2d');
      tCtx?.drawImage(
        fullCutoutCanvas,
        0,
        0,
        thumbCanvas.width,
        thumbCanvas.height
      );
      const thumbnailUrl = thumbCanvas.toDataURL('image/png');

      const item: CutoutItem = {
        id: `cutout-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: `Cutout ${state.cutouts.length + 1}`,
        createdAt: Date.now(),
        bbox,
        croppedBitmap,
        alphaMask: croppedAlpha,
        thumbnailUrl,
        style: structuredClone({
          ...nativeStyle,
          background: {
            ...nativeStyle.background,
            customImageBitmap: null,
          },
        }),
        sourcePromptPoints: state.promptPoints.map((p) => ({ ...p })),
        sourcePromptBox: state.promptBox ? { ...state.promptBox } : null,
        sourceGranularity: state.granularity,
      };

      // Save to tray and clear active prompt points so user can extract next item
      history.clear();
      set((prev) => ({
        cutouts: [...prev.cutouts, item],
        promptPoints: [],
        promptBox: null,
        promptPolygon: null,
        rawMasks: null,
        aiAlpha: null,
        manualDelta: null,
        finalAlpha: null,
        hoverAlpha: null,
        canUndo: false,
        canRedo: false,
        maskVersion: prev.maskVersion + 1,
      }));
    },

    loadCutoutForEdit: (id) => {
      const state = get();
      const item = state.cutouts.find((c) => c.id === id);
      if (!item || !state.workBitmap) return;

      // Reconstruct full-canvas alpha from item's cropped alpha, then downscale to working res
      const fullNativeAlpha = new Int16Array(
        state.imageWidth * state.imageHeight
      );
      for (let y = 0; y < item.bbox.height; y++) {
        const dstStart = (item.bbox.y + y) * state.imageWidth + item.bbox.x;
        const row = item.alphaMask.subarray(
          y * item.bbox.width,
          (y + 1) * item.bbox.width
        );
        for (let x = 0; x < item.bbox.width; x++) {
          fullNativeAlpha[dstStart + x] = row[x];
        }
      }

      const workAlphaInt = upscaleManualDelta(
        fullNativeAlpha,
        state.imageWidth,
        state.imageHeight,
        state.workWidth,
        state.workHeight
      );
      const workAlpha = new Uint8ClampedArray(workAlphaInt.length);
      for (let i = 0; i < workAlphaInt.length; i++) {
        workAlpha[i] = Math.max(0, Math.min(255, workAlphaInt[i]));
      }

      history.clear();
      set((prev) => ({
        mode: 'extract',
        promptPoints: item.sourcePromptPoints.map((p) => ({ ...p })),
        promptBox: item.sourcePromptBox ? { ...item.sourcePromptBox } : null,
        promptPolygon: null,
        granularity: item.sourceGranularity,
        aiAlpha: workAlpha,
        manualDelta: null,
        finalAlpha: workAlpha,
        style: {
          ...item.style,
          background: state.style.background,
        },
        maskVersion: prev.maskVersion + 1,
        canUndo: false,
        canRedo: false,
      }));
    },

    removeCutout: (id) =>
      set((state) => {
        const target = state.cutouts.find((c) => c.id === id);
        if (target) {
          target.croppedBitmap.close();
        }
        return {
          cutouts: state.cutouts.filter((c) => c.id !== id),
          sceneLayers: state.sceneLayers.filter((l) => l.cutoutId !== id),
        };
      }),

    setSceneAspect: (sceneAspect) => set({ sceneAspect }),

    addCutoutToScene: (cutoutId) => {
      const state = get();
      const cutout = state.cutouts.find((c) => c.id === cutoutId);
      if (!cutout) return;

      const maxZ = state.sceneLayers.reduce(
        (m, l) => Math.max(m, l.zIndex),
        0
      );
      const sceneW = state.imageWidth || 1080;
      const sceneH = state.imageHeight || 1080;

      const newLayer: SceneLayer = {
        id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        cutoutId: cutout.id,
        name: cutout.name,
        x: sceneW / 2,
        y: sceneH / 2,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        flipH: false,
        opacity: 1,
        blendMode: 'source-over',
        zIndex: maxZ + 1,
        visible: true,
      };

      set({
        sceneLayers: [...state.sceneLayers, newLayer],
        selectedLayerId: newLayer.id,
        selectedTextLayerId: null,
      });
    },

    updateSceneLayer: (id, patch) =>
      set((state) => ({
        sceneLayers: state.sceneLayers.map((l) =>
          l.id === id ? { ...l, ...patch } : l
        ),
      })),

    selectSceneLayer: (selectedLayerId) => set({ selectedLayerId }),

    bringLayerForward: (id) =>
      set((state) => {
        const sorted = [...state.sceneLayers].sort((a, b) => a.zIndex - b.zIndex);
        const idx = sorted.findIndex((l) => l.id === id);
        if (idx === -1 || idx === sorted.length - 1) return state;
        const current = sorted[idx];
        const next = sorted[idx + 1];
        return {
          sceneLayers: state.sceneLayers.map((l) => {
            if (l.id === current.id) return { ...l, zIndex: next.zIndex };
            if (l.id === next.id) return { ...l, zIndex: current.zIndex };
            return l;
          }),
        };
      }),

    sendLayerBackward: (id) =>
      set((state) => {
        const sorted = [...state.sceneLayers].sort((a, b) => a.zIndex - b.zIndex);
        const idx = sorted.findIndex((l) => l.id === id);
        if (idx <= 0) return state;
        const current = sorted[idx];
        const prev = sorted[idx - 1];
        return {
          sceneLayers: state.sceneLayers.map((l) => {
            if (l.id === current.id) return { ...l, zIndex: prev.zIndex };
            if (l.id === prev.id) return { ...l, zIndex: current.zIndex };
            return l;
          }),
        };
      }),

    removeSceneLayer: (id) =>
      set((state) => ({
        sceneLayers: state.sceneLayers.filter((l) => l.id !== id),
        selectedLayerId:
          state.selectedLayerId === id ? null : state.selectedLayerId,
      })),

    addSceneTextLayer: (text = 'New Text') =>
      set((state) => {
        const maxZ = Math.max(
          ...state.sceneLayers.map((l) => l.zIndex),
          ...state.sceneTextLayers.map((t) => t.zIndex),
          0
        );
        const sceneW = state.imageWidth || 1080;
        const sceneH = state.imageHeight || 1080;
        const t: SceneTextLayer = {
          id: `text-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text,
          x: sceneW / 2,
          y: sceneH / 2,
          fontSize: Math.max(36, Math.round(Math.min(sceneW, sceneH) * 0.08)),
          color: '#ffffff',
          fontWeight: 'bold',
          rotation: 0,
          opacity: 1,
          zIndex: maxZ + 1,
          visible: true,
        };
        return {
          sceneTextLayers: [...state.sceneTextLayers, t],
          selectedTextLayerId: t.id,
          selectedLayerId: null,
        };
      }),

    updateSceneTextLayer: (id, patch) =>
      set((state) => ({
        sceneTextLayers: state.sceneTextLayers.map((t) =>
          t.id === id ? { ...t, ...patch } : t
        ),
      })),

    selectSceneTextLayer: (selectedTextLayerId) =>
      set({ selectedTextLayerId, selectedLayerId: null }),

    removeSceneTextLayer: (id) =>
      set((state) => ({
        sceneTextLayers: state.sceneTextLayers.filter((t) => t.id !== id),
        selectedTextLayerId:
          state.selectedTextLayerId === id ? null : state.selectedTextLayerId,
      })),
  };
});
