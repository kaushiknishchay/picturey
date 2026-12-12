export type ModelTier = 'auto' | 'lite' | 'hd';
export type ResolvedModelTier = 'lite' | 'hd';
export type InferenceDevice = 'webgpu' | 'wasm';

export interface ModelConfig {
  tier: ResolvedModelTier;
  modelId: string;
  label: string;
  device: InferenceDevice;
  dtype: 'fp16' | 'q8' | 'fp32';
}

export interface DeviceCapabilities {
  hasWebGPU: boolean;
  deviceMemoryGB: number;
  isMobile: boolean;
  recommendedTier: ResolvedModelTier;
  recommendedDevice: InferenceDevice;
}

export type WorkerStatus =
  | 'idle'
  | 'loading_model'
  | 'model_ready'
  | 'encoding'
  | 'ready'
  | 'decoding'
  | 'error';

export type ErrorCategory =
  | 'model_load'
  | 'image_decode'
  | 'image_encode'
  | 'mask_decode'
  | 'unknown';

export interface AppError {
  category: ErrorCategory;
  title: string;
  message: string;
  technicalDetails?: string;
}

export interface ModelFileProgress {
  file: string;
  progress: number;
  done: boolean;
}

export interface ModelProgress {
  status: string;
  file?: string;
  progress?: number; // 0..100 overall monotonic progress
  loaded?: number;
  total?: number;
  files?: ModelFileProgress[];
}

export interface PromptPoint {
  x: number; // in original image pixel coordinates
  y: number; // in original image pixel coordinates
  label: 0 | 1; // 1 = positive, 0 = negative
}

export interface PromptBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type EditorMode = 'extract' | 'compose';

export type ActiveTool =
  | 'smart_click'
  | 'box_select'
  | 'polygon_select'
  | 'magic_erase'
  | 'brush_restore'
  | 'brush_erase'
  | 'hand';

export type OutlinePosition = 'outside' | 'center' | 'inside';

export interface OutlineSettings {
  enabled: boolean;
  width: number; // 1..100 px
  color: string; // hex
  position: OutlinePosition;
}

export type BackgroundType =
  | 'transparent'
  | 'solid'
  | 'gradient'
  | 'image'
  | 'blurred_original';

export interface GradientSettings {
  type: 'linear' | 'radial';
  color1: string;
  color2: string;
  angle: number; // 0..360 deg
}

export interface BackgroundSettings {
  type: BackgroundType;
  solidColor: string;
  gradient: GradientSettings;
  customImageUrl: string | null;
  customImageBitmap: ImageBitmap | null;
  blurRadius: number; // 0..50 px
}

export interface DropShadowSettings {
  enabled: boolean;
  offsetX: number; // -50..50 px
  offsetY: number; // -50..50 px
  blur: number; // 0..60 px
  color: string; // hex
  opacity: number; // 0..1
}

export interface EdgeRefineSettings {
  expandContract: number; // -15..15 px
  feather: number; // 0..20 px
  decontaminate: number; // 0..100 %
}

export interface StyleSettings {
  edgeRefine: EdgeRefineSettings;
  outline: OutlineSettings;
  background: BackgroundSettings;
  shadow: DropShadowSettings;
}

export interface RawSamMasks {
  /** 3 candidate masks concatenated as Float32Array of length 3 * maskW * maskH */
  logits: Float32Array;
  maskWidth: number;
  maskHeight: number;
  /** Unpadded resized dimensions inside the 1024x1024 input tensor */
  reshapedWidth: number;
  reshapedHeight: number;
  inputSize: number;
  iouScores: [number, number, number];
}

export interface CutoutItem {
  id: string;
  name: string;
  createdAt: number;
  /** Bounding box in original image coordinates */
  bbox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  /** Cropped full-res RGBA ImageBitmap of the source pixels within bbox */
  croppedBitmap: ImageBitmap;
  /** Full-res alpha mask (width * height) for the cropped bbox */
  alphaMask: Uint8ClampedArray;
  /** Preview data URL for fast filmstrip rendering */
  thumbnailUrl: string;
  /** Styling parameters snapshot (outline, shadow, edgeRefine) */
  style: StyleSettings;
  /** Original prompt state so user can click to re-edit */
  sourcePromptPoints: PromptPoint[];
  sourcePromptBox: PromptBox | null;
  sourceGranularity: 0 | 1 | 2;
}

export type SceneAspectPreset =
  | 'original'
  | '1:1'
  | '4:5'
  | '16:9'
  | '9:16'
  | 'yt_thumb';

export type LayerBlendMode = 'source-over' | 'multiply' | 'screen' | 'overlay';

export interface SceneLayer {
  id: string;
  cutoutId: string;
  name: string;
  x: number; // center x in scene coordinates
  y: number; // center y in scene coordinates
  scaleX: number;
  scaleY: number;
  rotation: number; // radians
  flipH: boolean;
  opacity: number; // 0..1
  blendMode: LayerBlendMode;
  zIndex: number;
  visible: boolean;
}

export interface SceneTextLayer {
  id: string;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  color: string;
  fontWeight: 'normal' | 'bold';
  rotation: number;
  opacity: number;
  zIndex: number;
  visible: boolean;
}

export type ExportFormat = 'png' | 'webp' | 'jpg';
export type ExportBounds = 'trim' | 'original';

export interface ExportOptions {
  format: ExportFormat;
  quality: number; // 10..100
  losslessWebP: boolean;
  bounds: ExportBounds;
  trimPadding: number; // px
  jpgMatteColor: string;
}

// Worker Message Protocol
export type WorkerInboundMessage =
  | {
      type: 'INIT_MODEL';
      config: ModelConfig;
    }
  | {
      type: 'ENCODE_IMAGE';
      bitmap: ImageBitmap;
      imageId: string;
    }
  | {
      type: 'DECODE_PROMPT';
      imageId: string;
      points: PromptPoint[];
      box: PromptBox | null;
      requestId: number;
      isHover?: boolean;
    };

export type WorkerOutboundMessage =
  | {
      type: 'MODEL_PROGRESS';
      progress: ModelProgress;
    }
  | {
      type: 'MODEL_READY';
      config: ModelConfig;
    }
  | {
      type: 'EMBEDDING_READY';
      imageId: string;
      reshapedWidth: number;
      reshapedHeight: number;
      inputSize: number;
    }
  | {
      type: 'MASK_RESULT';
      imageId: string;
      requestId: number;
      isHover: boolean;
      logits: Float32Array;
      maskWidth: number;
      maskHeight: number;
      reshapedWidth: number;
      reshapedHeight: number;
      inputSize: number;
      iouScores: [number, number, number];
    }
  | {
      type: 'ERROR';
      message: string;
      category?: ErrorCategory;
      fatal?: boolean;
    };
