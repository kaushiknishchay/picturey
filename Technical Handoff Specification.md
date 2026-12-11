# LocalCut Studio — Technical Specification & Implementation Handoff

## 1. Executive Summary & Core Constraints

**Objective:** Build a 100% client-side, zero-limitation, offline-capable Progressive Web App (PWA) for interactive image segmentation, cutout refinement, styling, multi-object extraction, and scene composition.

### Non-Negotiable Constraints
1. **Zero Server Dependency:** All AI inference, image processing, outline rendering, and `.zip` packaging MUST execute strictly inside the user's browser (WebGPU with automatic WebAssembly/CPU fallback). No user images or telemetry may ever leave the device.
2. **Zero Artificial Limits:** No maximum file size caps, no resolution downscaling on export, no watermarks, no usage quotas, and no authentication gates. Exports MUST preserve the exact native pixel dimensions of the source image (or cropped bounding box at 1:1 native pixel density).
3. **Offline-First PWA:** After initial load and model download, the entire application must function offline via Service Worker precaching and browser Cache API / OPFS model persistence.

---

## 2. Recommended Tech Stack

* **Build Tool:** Vite (`v6+`) with `vite-plugin-pwa` (Workbox `generateSW` strategy)
* **Framework:** React 19 + TypeScript (`strict: true`)
* **Styling & UI:** Tailwind CSS v4 + `lucide-react` icons
* **State Management:** Zustand (with `zundo` or custom command stack for Undo/Redo history of masks and canvas transforms)
* **In-Browser AI Inference:** `@huggingface/transformers` (`v3+`) / `onnxruntime-web` (configured with WebGPU execution provider + WASM SIMD multithreaded fallback)
* **Batch Archiving:** `jszip` + `file-saver` (or native Blob URL downloads)

---

## 3. AI Model Strategy & Adaptive Hardware Routing

To balance instant mobile startup with high-precision desktop editing, implement an adaptive model loader inside a dedicated Web Worker:

### Model Tiers
| Tier | Model ID (Hugging Face / ONNX) | Quantization / Size | Target Hardware |
| :--- | :--- | :--- | :--- |
| **Lite (Fast / Universal)** | `Xenova/slimsam-77-uniform` | `int8` / `fp16` (~15–35 MB) | Mobile devices, Safari without WebGPU, devices with `< 6 GB` RAM, or WASM fallback. |
| **HD (High Precision)** | `onnx-community/sam2.1-hiera-tiny-ONNX` (or `sam2.1-hiera-small`) | `fp16` (~145 MB) | Desktop browsers with `navigator.gpu` available and `>= 6 GB` device memory. |

### Adaptive Detection Logic (`src/utils/deviceCapabilities.ts`)
1. Check `const hasWebGPU = 'gpu' in navigator && Boolean(await navigator.gpu.requestAdapter())`.
2. Check device class via `navigator.deviceMemory` (defaulting to `4` if unsupported, e.g., Safari) and `navigator.maxTouchPoints > 0 && window.innerWidth < 1024`.
3. **Default Selection (`Auto` mode):**
   * If `hasWebGPU && !isMobile && deviceMemory >= 6` $\rightarrow$ load **HD Model** on `webgpu`.
   * Otherwise $\rightarrow$ load **Lite Model** on `webgpu` (if available) or `wasm` (if not).
4. **User Override:** Expose a top-bar selector (`Auto` | `Lite (~15MB)` | `HD (~145MB)`) that terminates/reloads the worker with the requested model and persists the choice in `localStorage`.

---

## 4. System Architecture & Directory Structure

```text
src/
├── workers/
│   └── segmentation.worker.ts    # Off-main-thread SAM encoder/decoder + progress emitter
├── engine/
│   ├── maskProcessor.ts          # Upsampling (1024->native), feathering, morphological expand/contract
│   ├── outlineRenderer.ts        # 2D Euclidean Distance Transform (EDT) for smooth sticker outlines
│   ├── compositor.ts             # Full-res export renderer (Cutout & Scene modes)
│   └── historyManager.ts         # Undo/Redo state snapshots (compressed RLE or ImageData)
├── store/
│   └── useEditorStore.ts         # Active image, prompt points, active mask, cutout tray, scene layers
├── components/
│   ├── layout/
│   │   ├── TopBar.tsx            # File open, Model selector, Mode toggle (Extract/Compose), Undo/Redo, Export
│   │   ├── LeftToolRail.tsx      # Smart Click, Box Select, Granularity cycle, Refine Brush, Hand/Zoom
│   │   ├── RightInspector.tsx    # Collapsible optional panel: Edge Refine, Outline, Background, Effects
│   │   └── BottomCutoutTray.tsx  # Filmstrip of extracted items + individual download & .ZIP batch export
│   ├── canvas/
│   │   ├── SegmentationCanvas.tsx # Interactive pan/zoom viewport, hover preview, brush cursor
│   │   └── SceneComposerCanvas.tsx# Multi-layer drag/resize/rotate canvas for Compose Mode
│   └── modals/
│       └── ExportModal.tsx       # Format (PNG/WebP/JPG), quality, auto-crop padding, clipboard copy
├── utils/
│   └── deviceCapabilities.ts     # WebGPU, RAM, and mobile detection
└── App.tsx
```

---

## 5. Detailed Functional Specifications

### 5.1 Unified Single-Screen Workspace
Users drop or select an image directly on the landing canvas (no multi-step wizard):
* **Left Tool Rail:** Always accessible for isolation & refinement.
* **Central Viewport:** Displays the image on a transparency checkerboard with smooth wheel-zoom and spacebar/middle-click pan.
* **Right Inspector (Collapsible & Optional):** Collapsed or non-intrusive by default so users who only want a clean transparent PNG can extract and export immediately, while users making stickers or thumbnails can toggle outlines, backgrounds, and shadows on the fly.
* **Mode Switcher (`Extract Assets` vs. `Compose Scene`):**
  * **Extract Assets (Default):** Focuses on isolating items one by one from the source photo and saving each to the Bottom Cutout Tray.
  * **Compose Scene (Optional):** Converts the central viewport into a multi-layer artboard where any items saved in the Bottom Cutout Tray can be placed, scaled, rotated, z-ordered, and exported together as a composite image.

### 5.2 Two-Stage Interactive Segmentation Pipeline (`segmentation.worker.ts`)
1. **Stage 1 — Image Encoding (Run Once per Image):**
   * When an image is loaded, resize a working copy to the model's expected input size (typically `1024x1024` padded/letterboxed) and compute `image_embeddings` inside the Web Worker.
   * Post `{ type: 'EMBEDDING_READY' }` back to the main thread.
2. **Stage 2 — Real-Time Mask Decoding (Run on Hover & Click):**
   * **Hover Preview:** Debounce pointer move (`~30ms`) and pass the current cursor coordinate as a temporary positive point to the lightweight mask decoder. Render a translucent tinted overlay (`rgba(59, 130, 246, 0.35)`) so users see what will be selected before clicking.
   * **Point Prompts:**
     * `Left-Click`: Add positive point (`label = 1`).
     * `Right-Click` or `Alt/Option + Click`: Add negative point (`label = 0`) to exclude unwanted regions (e.g., shadows or background gaps between arms).
   * **Box Prompt:** Dragging with the Box tool sends `[x1, y1, x2, y2]` bounding coordinates to isolate cluttered objects immediately.
   * **Mask Granularity Selector:** SAM decoders output 3 candidate masks per prompt (sub-part, whole object, grouped object) with IoU confidence scores. Default to the highest-scoring whole-object mask, and provide a `1 / 2 / 3` cycle button in the Left Rail so the user can toggle between e.g. *jacket only* vs. *entire person*.

### 5.3 Full-Resolution Mask Mapping & Manual Refinement (`maskProcessor.ts`)
* **Native Resolution Upsampling:** Never crop or export at `1024x1024`. Store the raw float logits from the SAM decoder (`256x256` or `1024x1024`), strip the letterbox padding, and bilinearly interpolate the soft probability map directly onto a `Uint8ClampedArray` matching the **exact original image width and height** ($W_{\text{orig}} \times H_{\text{orig}}$).
* **Manual Refinement Brush:**
  * Two modes: **Restore (Paint In)** and **Erase (Paint Out)**.
  * Configurable **Brush Size (`5px–200px`)** and **Hardness (`0%–100%`)**.
  * Operates directly on a `manualDeltaMask` layer composited with the AI mask (`finalAlpha = clamp(aiAlpha + manualDelta, 0, 255)`) so the user can still add AI points without losing brush strokes, or reset brush edits independently.
* **Edge Refinement Controls (Right Inspector):**
  * **Contract / Expand (`-15px` to `+15px`):** Morphological erosion/dilation on the alpha channel to eliminate background color fringe/halos around cutouts.
  * **Feather (`0px` to `20px`):** Gaussian blur applied strictly to the alpha channel for soft anti-aliased edges.

### 5.4 Non-Destructive Styling Engine (`outlineRenderer.ts` & `compositor.ts`)
All styling effects render non-destructively over the finalized alpha mask:
1. **Sticker / Subject Outline:**
   * Compute a fast **2D Euclidean Distance Transform (EDT)** (Felzenszwalb & Huttenlocher $O(N)$ separable algorithm in TypeScript/WASM) on the binarized alpha mask (`alpha > 127`).
   * Because EDT stores the exact Euclidean distance $d(x, y)$ from every pixel to the nearest subject edge, outlines of arbitrary thickness (`1px` to `100px`) render in `<15ms` with smooth rounded corners and anti-aliased edges (`smoothstep(width - 0.75, width + 0.75, d)`), avoiding jagged pixel-dilation artifacts.
   * Controls: Enabled toggle, **Width (`px`)**, **Color (Hex + Eyedropper)**, **Position (`Outside` | `Center` | `Inside`)**.
2. **Background Fill:**
   * `Transparent` (default — renders CSS/canvas checkerboard in UI, pure `alpha=0` on export)
   * `Solid Color` (color picker + eyedropper sampling from original image)
   * `Gradient` (2-stop linear/radial presets + angle)
   * `Custom Image` (upload local background image, scaled cover/contain)
   * `Blurred Original` (applies adjustable Gaussian blur `0–50px` to the source image behind the cutout)
3. **Drop Shadow:**
   * Toggle, Offset X (`-50` to `+50px`), Offset Y (`-50` to `+50px`), Blur (`0` to `60px`), Color & Opacity.

### 5.5 Multi-Cutout Tray & Scene Composer
* **Extracting Multiple Items (`Extract Assets` Mode):**
  * Clicking **"Save Cutout to Tray"** snapshots the current mask + styling parameters into the Bottom Cutout Tray as a `CutoutItem` object (storing full-res bounding-box cropped `ImageBitmap` + `Uint8Array` alpha mask + style metadata to keep memory footprint low).
  * Automatically clears active prompt points on the main canvas so the user can immediately click the next item in the photo.
  * Users can click any thumbnail in the tray to re-edit its mask/styles, download it individually, or click **"Download All (.ZIP)"**.
* **Scene Composition (`Compose Scene` Mode):**
  * Toggling the top-bar switch to `Compose Scene` opens an interactive canvas initialized to the source image dimensions (or custom aspect ratio presets: `1:1`, `4:5`, `16:9`, `Original`).
  * Users click items from the Bottom Cutout Tray to add them as transformable layers (`x`, `y`, `scaleX`, `scaleY`, `rotation`, `zIndex`, `flipH`).
  * Supports drag-to-move, corner-handle proportional scaling, top-handle rotation, layer forward/backward ordering, and shared or per-layer outlines/shadows.

### 5.6 Zero-Limit Export Engine (`ExportModal.tsx`)
* **Crop Bounds Option:**
  * `Trim to Subject (+ Custom Padding px)` — trims transparent excess around the cutout/outline/shadow while preserving 1:1 native pixel resolution.
  * `Original Canvas Dimensions` — preserves exact original pixel coordinates.
* **Formats:**
  * `PNG` (lossless RGBA)
  * `WebP` (lossless toggle or quality slider `10–100%`, preserves alpha)
  * `JPG` (quality slider `10–100%`; if background is set to Transparent, composite onto white or user-selected matte color)
* **Quick Actions:**
  * **Download File** (triggers native download at full native resolution)
  * **Copy to Clipboard** (`navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])`)
  * **Batch Export `.ZIP`** (generates `cutout_01.png`, `cutout_02.png`, etc. at full native resolution using `JSZip`)

---

## 6. PWA & Caching Configuration (`vite.config.ts`)

Configure `vite-plugin-pwa` so the app installs cleanly on desktop and mobile and operates offline:
1. **Precache App Shell:** Precache all `.js`, `.css`, `.html`, `.wasm` (ONNX Runtime WebAssembly binaries), and SVG icons via Workbox.
2. **Runtime Cache for Hugging Face / ONNX Model Weights:** Add a Workbox `CacheFirst` runtime caching rule matching `https://huggingface.co/**` and `https://cdn-lfs*.huggingface.co/**` with `cacheName: 'ai-models-cache'` and generous expiration (`maxEntries: 20`, `maxAgeSeconds: 60 * 60 * 24 * 365`).
3. **Cross-Origin Isolation Headers (Optional Performance Boost):** Configure `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` in `vite.config.ts` dev/preview headers (and document deployment headers for Vercel/Netlify/Cloudflare) to unlock `SharedArrayBuffer` multithreaded WASM execution on non-WebGPU devices.

---

## 7. Implementation Milestones & Verification Checklist

### Milestone 1: Project Setup, PWA & AI Worker
- [ ] Scaffold Vite + React + TypeScript + Tailwind CSS + `vite-plugin-pwa`.
- [ ] Implement `deviceCapabilities.ts` and `segmentation.worker.ts` with `SlimSAM-77` and `SAM 2.1 Tiny`.
- [ ] Verify model download progress bar, IndexedDB/Cache API persistence across reloads, and WebGPU $\rightarrow$ WASM fallback.

### Milestone 2: Interactive Segmentation & Native-Res Refinement
- [ ] Build `SegmentationCanvas.tsx` with pan/zoom, hover mask preview, `+`/`-` click prompts, box selection, and mask granularity cycling (`1/2/3`).
- [ ] Implement native-resolution mask upsampling and Restore/Erase brush (`manualDeltaMask`) + Undo/Redo stack.
- [ ] Implement Edge Feather and Contract/Expand controls.

### Milestone 3: Styling Engine, Cutout Tray & Dual Modes
- [ ] Implement fast 2D Euclidean Distance Transform (`outlineRenderer.ts`) for smooth sticker outlines.
- [ ] Build collapsible `RightInspector.tsx` (Outlines, Backgrounds, Drop Shadow).
- [ ] Build `BottomCutoutTray.tsx` for multi-item extraction and `SceneComposerCanvas.tsx` for optional multi-layer rearrangement.

### Milestone 4: Full-Resolution Export & Offline Verification
- [ ] Implement `ExportModal.tsx` with PNG, WebP, JPG, Auto-Crop Padding, Clipboard Copy, and `JSZip` batch export.
- [ ] Audit exported pixel dimensions against input image dimensions (confirm 0% downscaling).
- [ ] Test full offline functionality in Chrome DevTools (`Network -> Offline`) after initial model cache.