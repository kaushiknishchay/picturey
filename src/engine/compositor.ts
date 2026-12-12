import type {
  BackgroundSettings,
  CutoutItem,
  OutlineSettings,
  SceneLayer,
  StyleSettings,
} from '../types/editor';
import { computeMaskBoundingBox } from './maskProcessor';
import { renderOutlineAlpha } from './outlineRenderer';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/**
 * Scales pixel-based style parameters (outline width, shadow offset/blur, edge refine, bg blur)
 * from working proxy resolution to native export resolution.
 */
export function scaleStyleSettings(
  style: StyleSettings,
  scale: number
): StyleSettings {
  if (Math.abs(scale - 1) < 0.01) return style;
  return {
    edgeRefine: {
      expandContract: Math.round(style.edgeRefine.expandContract * scale),
      feather: Math.round(style.edgeRefine.feather * scale),
    },
    outline: {
      ...style.outline,
      width: Math.max(1, Math.round(style.outline.width * scale)),
    },
    background: {
      ...style.background,
      blurRadius: Math.round(style.background.blurRadius * scale),
    },
    shadow: {
      ...style.shadow,
      offsetX: Math.round(style.shadow.offsetX * scale),
      offsetY: Math.round(style.shadow.offsetY * scale),
      blur: Math.round(style.shadow.blur * scale),
    },
  };
}

/**
 * Creates a full-res canvas containing ONLY the masked subject (no outline/shadow/bg).
 */
export function buildSubjectCanvas(
  sourceImage: ImageBitmap | HTMLCanvasElement,
  alphaMask: Uint8ClampedArray,
  width: number,
  height: number
): HTMLCanvasElement {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.drawImage(sourceImage, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const len = width * height;

  for (let i = 0; i < len; i++) {
    data[i * 4 + 3] = alphaMask[i];
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Creates a solid-color canvas masked by an alpha array (used for EDT sticker outlines).
 */
export function buildColoredMaskCanvas(
  alphaMask: Uint8ClampedArray,
  width: number,
  height: number,
  hexColor: string
): HTMLCanvasElement {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const [r, g, b] = hexToRgb(hexColor);
  const imgData = ctx.createImageData(width, height);
  const data = imgData.data;
  const len = width * height;

  for (let i = 0; i < len; i++) {
    const a = alphaMask[i];
    if (a === 0) continue;
    const p = i * 4;
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
    data[p + 3] = a;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Composites subject + outline (Outside, Center, or Inside) onto a single transparent canvas.
 */
export function buildCutoutWithOutlineCanvas(
  sourceImage: ImageBitmap | HTMLCanvasElement,
  alphaMask: Uint8ClampedArray,
  width: number,
  height: number,
  outline: OutlineSettings
): HTMLCanvasElement {
  const subjectCanvas = buildSubjectCanvas(sourceImage, alphaMask, width, height);
  if (!outline.enabled || outline.width <= 0) {
    return subjectCanvas;
  }

  const outlineAlpha = renderOutlineAlpha(alphaMask, width, height, outline);
  if (!outlineAlpha) return subjectCanvas;

  const outlineCanvas = buildColoredMaskCanvas(
    outlineAlpha,
    width,
    height,
    outline.color
  );

  const out = createCanvas(width, height);
  const ctx = out.getContext('2d');
  if (!ctx) return subjectCanvas;

  if (outline.position === 'outside') {
    ctx.drawImage(outlineCanvas, 0, 0);
    ctx.drawImage(subjectCanvas, 0, 0);
  } else {
    // 'inside' or 'center': subject first, outline on top
    ctx.drawImage(subjectCanvas, 0, 0);
    ctx.drawImage(outlineCanvas, 0, 0);
  }

  return out;
}

/**
 * Draws the configured background onto a target 2D canvas context.
 */
export function renderBackgroundLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  background: BackgroundSettings,
  sourceImage?: ImageBitmap | HTMLCanvasElement | null
): void {
  if (background.type === 'transparent') return;

  if (background.type === 'solid') {
    ctx.fillStyle = background.solidColor;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  if (background.type === 'gradient') {
    const { type, color1, color2, angle } = background.gradient;
    let grad: CanvasGradient;
    if (type === 'radial') {
      const cx = width / 2;
      const cy = height / 2;
      const r = Math.hypot(cx, cy);
      grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    } else {
      const rad = ((angle - 90) * Math.PI) / 180;
      const halfDiag = Math.hypot(width, height) / 2;
      const cx = width / 2;
      const cy = height / 2;
      const dx = Math.cos(rad) * halfDiag;
      const dy = Math.sin(rad) * halfDiag;
      grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    }
    grad.addColorStop(0, color1);
    grad.addColorStop(1, color2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  if (background.type === 'image' && background.customImageBitmap) {
    const img = background.customImageBitmap;
    const scale = Math.max(width / img.width, height / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const dx = (width - drawW) / 2;
    const dy = (height - drawH) / 2;
    ctx.drawImage(img, dx, dy, drawW, drawH);
    return;
  }

  if (background.type === 'blurred_original' && sourceImage) {
    ctx.save();
    if (background.blurRadius > 0) {
      ctx.filter = `blur(${background.blurRadius}px)`;
    }
    // Slight overscan to avoid transparent edge artifacts from blur
    const pad = background.blurRadius * 2;
    ctx.drawImage(sourceImage, -pad, -pad, width + pad * 2, height + pad * 2);
    ctx.restore();
  }
}

/**
 * Computes the tight bounding box of the styled cutout (subject + outline + shadow + padding).
 */
export function computeStyledBoundingBox(
  alphaMask: Uint8ClampedArray,
  width: number,
  height: number,
  style: StyleSettings,
  padding: number
): { x: number; y: number; width: number; height: number } {
  const baseBox = computeMaskBoundingBox(alphaMask, width, height) ?? {
    x: 0,
    y: 0,
    width,
    height,
  };

  const outlineExpand = style.outline.enabled
    ? style.outline.position === 'outside'
      ? Math.ceil(style.outline.width)
      : style.outline.position === 'center'
        ? Math.ceil(style.outline.width / 2)
        : 0
    : 0;

  const shadowLeft = style.shadow.enabled
    ? Math.max(0, Math.ceil(style.shadow.blur - style.shadow.offsetX))
    : 0;
  const shadowRight = style.shadow.enabled
    ? Math.max(0, Math.ceil(style.shadow.blur + style.shadow.offsetX))
    : 0;
  const shadowTop = style.shadow.enabled
    ? Math.max(0, Math.ceil(style.shadow.blur - style.shadow.offsetY))
    : 0;
  const shadowBottom = style.shadow.enabled
    ? Math.max(0, Math.ceil(style.shadow.blur + style.shadow.offsetY))
    : 0;

  const x1 = Math.max(0, baseBox.x - outlineExpand - shadowLeft - padding);
  const y1 = Math.max(0, baseBox.y - outlineExpand - shadowTop - padding);
  const x2 = Math.min(
    width,
    baseBox.x + baseBox.width + outlineExpand + shadowRight + padding
  );
  const y2 = Math.min(
    height,
    baseBox.y + baseBox.height + outlineExpand + shadowBottom + padding
  );

  return {
    x: x1,
    y: y1,
    width: Math.max(1, x2 - x1),
    height: Math.max(1, y2 - y1),
  };
}

/**
 * Renders the complete styled cutout at full 1:1 native pixel resolution.
 */
export function renderStyledCutout(
  sourceImage: ImageBitmap | HTMLCanvasElement,
  alphaMask: Uint8ClampedArray,
  width: number,
  height: number,
  style: StyleSettings,
  cropBounds?: { x: number; y: number; width: number; height: number } | null
): HTMLCanvasElement {
  const targetW = cropBounds ? cropBounds.width : width;
  const targetH = cropBounds ? cropBounds.height : height;
  const offsetX = cropBounds ? -cropBounds.x : 0;
  const offsetY = cropBounds ? -cropBounds.y : 0;

  const out = createCanvas(targetW, targetH);
  const ctx = out.getContext('2d');
  if (!ctx) return out;

  // 1. Background
  ctx.save();
  ctx.translate(offsetX, offsetY);
  renderBackgroundLayer(ctx, width, height, style.background, sourceImage);
  ctx.restore();

  // 2. Subject + Outline
  const fgCanvas = buildCutoutWithOutlineCanvas(
    sourceImage,
    alphaMask,
    width,
    height,
    style.outline
  );

  // 3. Drop Shadow + Foreground
  ctx.save();
  ctx.translate(offsetX, offsetY);
  if (style.shadow.enabled) {
    const [r, g, b] = hexToRgb(style.shadow.color);
    ctx.shadowColor = `rgba(${r}, ${g}, ${b}, ${style.shadow.opacity})`;
    ctx.shadowBlur = style.shadow.blur;
    ctx.shadowOffsetX = style.shadow.offsetX;
    ctx.shadowOffsetY = style.shadow.offsetY;
  }
  ctx.drawImage(fgCanvas, 0, 0);
  ctx.restore();

  return out;
}

/**
 * Renders the multi-layer Scene Composer artboard at full native resolution.
 */
export function renderSceneComposition(
  sceneWidth: number,
  sceneHeight: number,
  background: BackgroundSettings,
  sourceImage: ImageBitmap | null,
  layers: SceneLayer[],
  cutouts: CutoutItem[]
): HTMLCanvasElement {
  const out = createCanvas(sceneWidth, sceneHeight);
  const ctx = out.getContext('2d');
  if (!ctx) return out;

  renderBackgroundLayer(ctx, sceneWidth, sceneHeight, background, sourceImage);

  const sorted = [...layers]
    .filter((l) => l.visible)
    .sort((a, b) => a.zIndex - b.zIndex);

  const cutoutMap = new Map(cutouts.map((c) => [c.id, c]));

  for (const layer of sorted) {
    const cutout = cutoutMap.get(layer.cutoutId);
    if (!cutout) continue;

    const fg = buildCutoutWithOutlineCanvas(
      cutout.croppedBitmap,
      cutout.alphaMask,
      cutout.bbox.width,
      cutout.bbox.height,
      cutout.style.outline
    );

    ctx.save();
    ctx.translate(layer.x, layer.y);
    ctx.rotate(layer.rotation);
    ctx.scale(
      layer.scaleX * (layer.flipH ? -1 : 1),
      layer.scaleY
    );

    if (cutout.style.shadow.enabled) {
      const [r, g, b] = hexToRgb(cutout.style.shadow.color);
      ctx.shadowColor = `rgba(${r}, ${g}, ${b}, ${cutout.style.shadow.opacity})`;
      ctx.shadowBlur = cutout.style.shadow.blur;
      ctx.shadowOffsetX = cutout.style.shadow.offsetX;
      ctx.shadowOffsetY = cutout.style.shadow.offsetY;
    }

    ctx.drawImage(fg, -cutout.bbox.width / 2, -cutout.bbox.height / 2);
    ctx.restore();
  }

  return out;
}
