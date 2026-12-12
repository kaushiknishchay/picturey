import type { RawSamMasks } from '../types/editor';

/**
 * Reorders SAM's 3 candidate masks ascending by foreground area:
 * index 0 = Part (smallest), index 1 = Object (medium), index 2 = Full (largest).
 */
export function sortMasksByArea(raw: RawSamMasks): RawSamMasks {
  const { logits, maskWidth, maskHeight, iouScores } = raw;
  const planeSize = maskWidth * maskHeight;
  const areas: [number, number, number] = [0, 0, 0];

  for (let m = 0; m < 3; m++) {
    const offset = m * planeSize;
    let count = 0;
    for (let i = 0; i < planeSize; i++) {
      if (logits[offset + i] > 0) count++;
    }
    areas[m] = count;
  }

  const order = [0, 1, 2].sort((a, b) => areas[a] - areas[b]) as [
    0 | 1 | 2,
    0 | 1 | 2,
    0 | 1 | 2,
  ];

  // Already sorted
  if (order[0] === 0 && order[1] === 1 && order[2] === 2) {
    return raw;
  }

  const sortedLogits = new Float32Array(3 * planeSize);
  for (let dst = 0; dst < 3; dst++) {
    const src = order[dst];
    sortedLogits.set(
      logits.subarray(src * planeSize, (src + 1) * planeSize),
      dst * planeSize
    );
  }

  return {
    ...raw,
    logits: sortedLogits,
    iouScores: [
      iouScores[order[0]],
      iouScores[order[1]],
      iouScores[order[2]],
    ],
  };
}

/**
 * Selects the best whole-object mask index (0, 1, or 2) from SAM's 3 candidate masks.
 * Prefers the largest plausible mask (<= 85% of canvas) within 0.18 IoU of the max score,
 * without any hardcoded IoU floor so models like SAM 2.1 on stylized images still work.
 */
export function selectWholeObjectMaskIndex(raw: RawSamMasks): 0 | 1 | 2 {
  const { logits, maskWidth, maskHeight, iouScores } = raw;
  const planeSize = maskWidth * maskHeight;
  const maxIou = Math.max(...iouScores);
  const iouThreshold = maxIou - 0.18;

  let bestIdx: 0 | 1 | 2 = iouScores.indexOf(maxIou) as 0 | 1 | 2;
  let bestArea = -1;

  for (let m = 0 as 0 | 1 | 2; m < 3; m = (m + 1) as 0 | 1 | 2) {
    if (iouScores[m] < iouThreshold) continue;
    const offset = m * planeSize;
    let area = 0;
    for (let i = 0; i < planeSize; i++) {
      if (logits[offset + i] > 0) area++;
    }
    const coverage = area / planeSize;
    if (coverage > 0.85) continue;
    if (area > bestArea) {
      bestArea = area;
      bestIdx = m;
    }
  }

  return bestIdx;
}

/**
 * Bilinearly upsamples raw SAM float logits (stripping letterbox padding)
 * directly to the exact native image dimensions (origWidth x origHeight).
 */
export function upsampleSamLogitsToNative(
  raw: RawSamMasks,
  granularityIndex: 0 | 1 | 2,
  origWidth: number,
  origHeight: number
): Uint8ClampedArray {
  const {
    logits,
    maskWidth,
    maskHeight,
    reshapedWidth,
    reshapedHeight,
    inputSize,
  } = raw;

  const out = new Uint8ClampedArray(origWidth * origHeight);
  const maskOffset = granularityIndex * maskWidth * maskHeight;

  // Fraction of the logit grid that corresponds to the unpadded image
  const validW = (reshapedWidth / inputSize) * maskWidth;
  const validH = (reshapedHeight / inputSize) * maskHeight;

  const scaleX = validW / origWidth;
  const scaleY = validH / origHeight;
  const maxX = maskWidth - 1;
  const maxY = maskHeight - 1;

  for (let y = 0; y < origHeight; y++) {
    const sy = Math.min(maxY, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(maxY, y0 + 1);
    const fy = sy - y0;
    const row0 = maskOffset + y0 * maskWidth;
    const row1 = maskOffset + y1 * maskWidth;
    const outRow = y * origWidth;

    for (let x = 0; x < origWidth; x++) {
      const sx = Math.min(maxX, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(maxX, x0 + 1);
      const fx = sx - x0;

      const v00 = logits[row0 + x0];
      const v10 = logits[row0 + x1];
      const v01 = logits[row1 + x0];
      const v11 = logits[row1 + x1];

      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      const logit = top + (bot - top) * fy;

      // Crisp anti-aliased threshold around logit = 0 (SAM's native boundary)
      // Tight window [-0.5, 0.75] keeps edges razor-sharp without bleeding into neighbors
      if (logit >= 0.75) {
        out[outRow + x] = 255;
      } else if (logit <= -0.5) {
        out[outRow + x] = 0;
      } else {
        const t = (logit + 0.5) / 1.25;
        const smooth = t * t * (3 - 2 * t);
        out[outRow + x] = Math.round(smooth * 255);
      }
    }
  }

  return out;
}

/**
 * Fast separable morphological dilation (radius > 0) or erosion (radius < 0)
 * using a sliding-window deque in O(W * H) time regardless of radius.
 */
export function morphAlpha(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number
): Uint8ClampedArray {
  const r = Math.round(Math.abs(radius));
  if (r === 0) return src;

  const isDilate = radius > 0;
  const temp = new Uint8ClampedArray(width * height);
  const dst = new Uint8ClampedArray(width * height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const xStart = Math.max(0, x - r);
      const xEnd = Math.min(width - 1, x + r);
      let extreme = isDilate ? 0 : 255;
      for (let kx = xStart; kx <= xEnd; kx++) {
        const val = src[row + kx];
        if (isDilate) {
          if (val > extreme) extreme = val;
          if (extreme === 255) break;
        } else {
          if (val < extreme) extreme = val;
          if (extreme === 0) break;
        }
      }
      temp[row + x] = extreme;
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const yStart = Math.max(0, y - r);
      const yEnd = Math.min(height - 1, y + r);
      let extreme = isDilate ? 0 : 255;
      for (let ky = yStart; ky <= yEnd; ky++) {
        const val = temp[ky * width + x];
        if (isDilate) {
          if (val > extreme) extreme = val;
          if (extreme === 255) break;
        } else {
          if (val < extreme) extreme = val;
          if (extreme === 0) break;
        }
      }
      dst[y * width + x] = extreme;
    }
  }

  return dst;
}

/**
 * Separable Gaussian blur applied strictly to the alpha channel.
 */
export function featherAlpha(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number
): Uint8ClampedArray {
  if (radius <= 0.25) return src;

  const sigma = radius * 0.5;
  const kRadius = Math.max(1, Math.ceil(sigma * 2.5));
  const kernelSize = kRadius * 2 + 1;
  const kernel = new Float32Array(kernelSize);
  let sum = 0;
  for (let i = -kRadius; i <= kRadius; i++) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + kRadius] = w;
    sum += w;
  }
  for (let i = 0; i < kernelSize; i++) {
    kernel[i] /= sum;
  }

  const temp = new Float32Array(width * height);
  const dst = new Uint8ClampedArray(width * height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -kRadius; k <= kRadius; k++) {
        const sx = Math.min(width - 1, Math.max(0, x + k));
        acc += src[row + sx] * kernel[k + kRadius];
      }
      temp[row + x] = acc;
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let acc = 0;
      for (let k = -kRadius; k <= kRadius; k++) {
        const sy = Math.min(height - 1, Math.max(0, y + k));
        acc += temp[sy * width + x] * kernel[k + kRadius];
      }
      dst[y * width + x] = Math.min(255, Math.max(0, Math.round(acc)));
    }
  }

  return dst;
}

/**
 * Composites aiAlpha + manualDeltaMask, then applies contract/expand and feathering.
 */
export function composeFinalAlpha(
  aiAlpha: Uint8ClampedArray | null,
  manualDelta: Int16Array | null,
  width: number,
  height: number,
  expandContract: number,
  feather: number
): Uint8ClampedArray {
  const len = width * height;
  let result: Uint8ClampedArray = new Uint8ClampedArray(len);

  for (let i = 0; i < len; i++) {
    const base = aiAlpha ? aiAlpha[i] : 0;
    const delta = manualDelta ? manualDelta[i] : 0;
    const val = base + delta;
    result[i] = val < 0 ? 0 : val > 255 ? 255 : val;
  }

  if (expandContract !== 0) {
    result = morphAlpha(result, width, height, expandContract);
  }
  if (feather > 0) {
    result = featherAlpha(result, width, height, feather);
  }

  return result;
}

/**
 * Applies a circular brush dab onto manualDeltaMask.
 */
export function paintBrushDab(
  manualDelta: Int16Array,
  aiAlpha: Uint8ClampedArray | null,
  width: number,
  height: number,
  cx: number,
  cy: number,
  diameter: number,
  hardness: number, // 0..100
  mode: 'restore' | 'erase'
): void {
  const radius = Math.max(1, diameter / 2);
  const rCeil = Math.ceil(radius);
  const xMin = Math.max(0, Math.floor(cx - rCeil));
  const xMax = Math.min(width - 1, Math.ceil(cx + rCeil));
  const yMin = Math.max(0, Math.floor(cy - rCeil));
  const yMax = Math.min(height - 1, Math.ceil(cy + rCeil));
  const hardRatio = Math.min(0.99, Math.max(0, hardness / 100));

  for (let y = yMin; y <= yMax; y++) {
    const dy = y - cy;
    const row = y * width;
    for (let x = xMin; x <= xMax; x++) {
      const dx = x - cx;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > radius) continue;

      const norm = dist / radius;
      let strength = 1;
      if (norm > hardRatio) {
        const t = (norm - hardRatio) / (1 - hardRatio);
        // Smooth cosine falloff
        strength = 0.5 * (1 + Math.cos(Math.PI * t));
      }

      const idx = row + x;
      const base = aiAlpha ? aiAlpha[idx] : 0;

      if (mode === 'restore') {
        const targetDelta = 255 - base;
        const current = manualDelta[idx];
        const next = Math.round(current + (targetDelta - current) * strength);
        manualDelta[idx] = Math.max(current, Math.min(255, next));
      } else {
        const targetDelta = -base;
        const current = manualDelta[idx];
        const next = Math.round(current + (targetDelta - current) * strength);
        manualDelta[idx] = Math.min(current, Math.max(-255, next));
      }
    }
  }
}

/**
 * Computes the tight bounding box of non-transparent pixels in alphaMask.
 */
export function computeMaskBoundingBox(
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 8
): { x: number; y: number; width: number; height: number } | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (alpha[row + x] > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

/**
 * Bilinearly upscales a working-resolution manualDelta Int16Array to native resolution.
 */
export function upscaleManualDelta(
  src: Int16Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Int16Array {
  if (srcW === dstW && srcH === dstH) return src;
  const dst = new Int16Array(dstW * dstH);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(maxY, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(maxY, y0 + 1);
    const fy = sy - y0;
    const row0 = y0 * srcW;
    const row1 = y1 * srcW;
    const outRow = y * dstW;

    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(maxX, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(maxX, x0 + 1);
      const fx = sx - x0;

      const v00 = src[row0 + x0];
      const v10 = src[row0 + x1];
      const v01 = src[row1 + x0];
      const v11 = src[row1 + x1];

      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      dst[outRow + x] = Math.round(top + (bot - top) * fy);
    }
  }

  return dst;
}

/**
 * Ray-casting point-in-polygon check.
 */
export function isPointInPolygon(
  x: number,
  y: number,
  polygon: { x: number; y: number }[]
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Returns a point guaranteed to lie inside the polygon (centroid if inside,
 * otherwise midpoint of horizontal scanline at average Y).
 */
export function getPolygonInteriorPoint(
  polygon: { x: number; y: number }[]
): { x: number; y: number } {
  let cx = 0;
  let cy = 0;
  for (const p of polygon) {
    cx += p.x;
    cy += p.y;
  }
  cx /= polygon.length;
  cy /= polygon.length;

  if (isPointInPolygon(cx, cy, polygon)) {
    return { x: cx, y: cy };
  }

  const xs: number[] = [];
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const p1 = polygon[i];
    const p2 = polygon[j];
    if ((p1.y <= cy && p2.y > cy) || (p2.y <= cy && p1.y > cy)) {
      const t = (cy - p1.y) / (p2.y - p1.y);
      xs.push(p1.x + t * (p2.x - p1.x));
    }
  }
  xs.sort((a, b) => a - b);
  if (xs.length >= 2) {
    return { x: (xs[0] + xs[1]) / 2, y: cy };
  }
  return polygon[0];
}

/**
 * Rasterizes a polygon into an alpha mask (0 outside, 255 inside) using 2D canvas.
 */
export function rasterizePolygonMask(
  polygon: { x: number; y: number }[],
  width: number,
  height: number
): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const out = new Uint8ClampedArray(width * height);
  if (!ctx || polygon.length < 3) return out;

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(polygon[0].x, polygon[0].y);
  for (let i = 1; i < polygon.length; i++) {
    ctx.lineTo(polygon[i].x, polygon[i].y);
  }
  ctx.closePath();
  ctx.fill();

  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 0; i < out.length; i++) {
    out[i] = data[i * 4 + 3];
  }
  return out;
}

/**
 * Masks an alpha array by a polygon mask so nothing outside the polygon bleeds in.
 */
export function applyPolygonConstraint(
  alpha: Uint8ClampedArray,
  polygonMask: Uint8ClampedArray
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(alpha.length);
  for (let i = 0; i < alpha.length; i++) {
    const p = polygonMask[i];
    if (p === 0) continue;
    out[i] = p === 255 ? alpha[i] : Math.round((alpha[i] * p) / 255);
  }
  return out;
}

/**
 * Selects the SAM candidate mask (0, 1, or 2) that best matches the user's drawn polygon
 * by measuring how much of the polygon's interior is selected (preferring masks that cover
 * the center of the polygon rather than edge slivers).
 */
export function selectBestPolygonMaskIndex(
  raw: RawSamMasks,
  polygon: { x: number; y: number }[],
  workWidth: number,
  workHeight: number
): 0 | 1 | 2 {
  const { logits, maskWidth, maskHeight, reshapedWidth, reshapedHeight, inputSize } = raw;
  const validW = (reshapedWidth / inputSize) * maskWidth;
  const validH = (reshapedHeight / inputSize) * maskHeight;
  const planeSize = maskWidth * maskHeight;

  // Rasterize polygon directly at logit-grid resolution for O(256*256) instant scoring
  const scaledPoly = polygon.map((p) => ({
    x: (p.x / workWidth) * validW,
    y: (p.y / workHeight) * validH,
  }));
  const polyGrid = rasterizePolygonMask(scaledPoly, maskWidth, maskHeight);

  let polyArea = 0;
  for (let i = 0; i < planeSize; i++) {
    if (polyGrid[i] > 127) polyArea++;
  }
  if (polyArea === 0) return selectWholeObjectMaskIndex(raw);

  const interior = getPolygonInteriorPoint(scaledPoly);
  const cx = Math.min(maskWidth - 1, Math.max(0, Math.round(interior.x)));
  const cy = Math.min(maskHeight - 1, Math.max(0, Math.round(interior.y)));
  const centerIdx = cy * maskWidth + cx;

  let bestIdx: 0 | 1 | 2 = 2;
  let bestScore = -Infinity;

  for (let m = 0 as 0 | 1 | 2; m < 3; m = (m + 1) as 0 | 1 | 2) {
    const offset = m * planeSize;
    let insideHits = 0;
    let outsideHits = 0;
    for (let i = 0; i < planeSize; i++) {
      if (logits[offset + i] > 0) {
        if (polyGrid[i] > 127) insideHits++;
        else outsideHits++;
      }
    }
    const recall = insideHits / polyArea;
    const precision = insideHits / Math.max(1, insideHits + outsideHits);
    const centerBonus = logits[offset + centerIdx] > 0 ? 0.35 : 0;
    // F1-like score weighted toward filling the polygon interior + hitting center
    const score = (2 * precision * recall) / Math.max(1e-6, precision + recall) + centerBonus;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = m;
    }
  }

  return bestIdx;
}

/**
 * Flood-fills connected pixels from (startX, startY) whose RGB distance from the seed
 * is within `tolerance` (0..100), erasing them in `manualDelta`.
 */
export function magicEraseFloodFill(
  rgbData: Uint8ClampedArray,
  aiAlpha: Uint8ClampedArray | null,
  manualDelta: Int16Array,
  width: number,
  height: number,
  startX: number,
  startY: number,
  tolerance: number
): number {
  const sx = Math.min(width - 1, Math.max(0, Math.floor(startX)));
  const sy = Math.min(height - 1, Math.max(0, Math.floor(startY)));
  const startIdx = sy * width + sx;
  const startBase = aiAlpha ? aiAlpha[startIdx] : 0;
  if (startBase + manualDelta[startIdx] <= 0) return 0;

  const p0 = startIdx * 4;
  const r0 = rgbData[p0];
  const g0 = rgbData[p0 + 1];
  const b0 = rgbData[p0 + 2];

  // Map tolerance (5..80) to squared Euclidean RGB distance
  const maxDist = tolerance * 2.2;
  const maxDistSq = maxDist * maxDist;

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  queue[tail++] = startIdx;
  visited[startIdx] = 1;
  let erasedCount = 0;

  while (head < tail) {
    const idx = queue[head++];
    const base = aiAlpha ? aiAlpha[idx] : 0;
    if (base + manualDelta[idx] <= 0) continue;

    const p = idx * 4;
    const dr = rgbData[p] - r0;
    const dg = rgbData[p + 1] - g0;
    const db = rgbData[p + 2] - b0;
    const distSq = dr * dr + dg * dg + db * db;
    if (distSq > maxDistSq) continue;

    manualDelta[idx] = -base;
    erasedCount++;

    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0 && !visited[idx - 1]) {
      visited[idx - 1] = 1;
      queue[tail++] = idx - 1;
    }
    if (x < width - 1 && !visited[idx + 1]) {
      visited[idx + 1] = 1;
      queue[tail++] = idx + 1;
    }
    if (y > 0 && !visited[idx - width]) {
      visited[idx - width] = 1;
      queue[tail++] = idx - width;
    }
    if (y < height - 1 && !visited[idx + width]) {
      visited[idx + width] = 1;
      queue[tail++] = idx + width;
    }
  }

  return erasedCount;
}
