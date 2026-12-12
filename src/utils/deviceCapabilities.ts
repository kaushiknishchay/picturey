import type {
  DeviceCapabilities,
  InferenceDevice,
  ModelConfig,
  ModelTier,
  ResolvedModelTier,
} from '../types/editor';

const MODEL_TIER_STORAGE_KEY = 'localcut_model_tier';

export const MODEL_CATALOG: Record<
  ResolvedModelTier,
  { modelId: string; label: string; sizeLabel: string }
> = {
  lite: {
    modelId: 'Xenova/slimsam-77-uniform',
    label: 'Lite (~15MB)',
    sizeLabel: '~15–35 MB',
  },
  hd: {
    modelId: 'onnx-community/sam2.1-hiera-tiny-ONNX',
    label: 'HD (~145MB)',
    sizeLabel: '~145 MB',
  },
};

export async function detectDeviceCapabilities(): Promise<DeviceCapabilities> {
  // Firefox's WebGPU backend currently triggers ConvTranspose checkerboard artifacts in onnxruntime-web
  const isFirefox =
    typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent);

  let hasWebGPU = false;
  if (!isFirefox) {
    try {
      const gpu = (
        navigator as Navigator & {
          gpu?: { requestAdapter: () => Promise<unknown> };
        }
      ).gpu;
      if (typeof navigator !== 'undefined' && gpu) {
        const adapter = await gpu.requestAdapter();
        hasWebGPU = Boolean(adapter);
      }
    } catch {
      hasWebGPU = false;
    }
  }

  const nav = navigator as Navigator & { deviceMemory?: number };
  const deviceMemoryGB = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 4;

  const isMobile =
    typeof window !== 'undefined' &&
    navigator.maxTouchPoints > 0 &&
    window.innerWidth < 1024;

  // Default Auto to SlimSAM-77 (fast, accurate, and avoids SAM2.1 WebGPU ConvTranspose checkerboard bugs)
  const recommendedTier: ResolvedModelTier = 'lite';
  const recommendedDevice: InferenceDevice = hasWebGPU ? 'webgpu' : 'wasm';

  return {
    hasWebGPU,
    deviceMemoryGB,
    isMobile,
    recommendedTier,
    recommendedDevice,
  };
}

export function resolveModelConfig(
  requestedTier: ModelTier,
  capabilities: DeviceCapabilities
): ModelConfig {
  const tier: ResolvedModelTier =
    requestedTier === 'auto' ? capabilities.recommendedTier : requestedTier;

  // SAM 2.1 Tiny has WebGPU ConvTranspose checkerboard artifacts in onnxruntime-web;
  // run HD on WASM for clean masks, and Lite (SlimSAM-77) on WebGPU or WASM.
  const device: InferenceDevice =
    tier === 'hd' ? 'wasm' : capabilities.hasWebGPU ? 'webgpu' : 'wasm';
  const entry = MODEL_CATALOG[tier];

  const dtype: ModelConfig['dtype'] =
    device === 'webgpu' ? 'fp32' : tier === 'lite' ? 'q8' : 'fp32';

  return {
    tier,
    modelId: entry.modelId,
    label: entry.label,
    device,
    dtype,
  };
}

export function getSavedModelTier(): ModelTier {
  try {
    const saved = localStorage.getItem(MODEL_TIER_STORAGE_KEY);
    if (saved === 'auto' || saved === 'lite' || saved === 'hd') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

export function saveModelTier(tier: ModelTier): void {
  try {
    localStorage.setItem(MODEL_TIER_STORAGE_KEY, tier);
  } catch {
    // ignore storage errors
  }
}
