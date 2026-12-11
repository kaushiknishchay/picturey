import type { OutlineSettings } from '../types/editor';

const INF = 1e20;

/**
 * 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher, 2012).
 * Runs in O(n) time using the lower envelope of parabolas.
 */
function edt1d(
  f: Float32Array,
  n: number,
  d: Float32Array,
  v: Int32Array,
  z: Float32Array
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;

  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) {
      k++;
    }
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

/**
 * Computes 2D Euclidean Distance Transform for a binary condition.
 * Returns the exact Euclidean distance from each pixel to the nearest pixel
 * where `isSeed(i)` is true.
 */
export function computeEuclideanDistanceTransform(
  alphaMask: Uint8ClampedArray,
  width: number,
  height: number,
  seedInsideSubject: boolean
): Float32Array {
  const len = width * height;
  const distSq = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    const isSubject = alphaMask[i] > 127;
    const isSeed = seedInsideSubject ? isSubject : !isSubject;
    distSq[i] = isSeed ? 0 : INF;
  }

  const maxDim = Math.max(width, height);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  // Transform along columns
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      f[y] = distSq[y * width + x];
    }
    edt1d(f, height, d, v, z);
    for (let y = 0; y < height; y++) {
      distSq[y * width + x] = d[y];
    }
  }

  // Transform along rows
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      f[x] = distSq[row + x];
    }
    edt1d(f, width, d, v, z);
    for (let x = 0; x < width; x++) {
      distSq[row + x] = Math.sqrt(d[x]);
    }
  }

  return distSq;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Renders a smooth, anti-aliased sticker/subject outline alpha mask
 * using the 2D Euclidean Distance Transform.
 */
export function renderOutlineAlpha(
  alphaMask: Uint8ClampedArray,
  width: number,
  height: number,
  outline: OutlineSettings
): Uint8ClampedArray | null {
  if (!outline.enabled || outline.width <= 0) return null;

  const out = new Uint8ClampedArray(width * height);
  const w = outline.width;

  if (outline.position === 'outside') {
    const distToSubject = computeEuclideanDistanceTransform(
      alphaMask,
      width,
      height,
      true
    );
    for (let i = 0; i < out.length; i++) {
      const d = distToSubject[i];
      if (d <= 0) {
        // Inside subject: outline sits behind subject, full coverage at boundary
        out[i] = 255;
      } else if (d < w + 0.75) {
        const cov = 1 - smoothstep(w - 0.75, w + 0.75, d);
        out[i] = Math.round(cov * 255);
      }
    }
  } else if (outline.position === 'inside') {
    const distToBg = computeEuclideanDistanceTransform(
      alphaMask,
      width,
      height,
      false
    );
    for (let i = 0; i < out.length; i++) {
      if (alphaMask[i] <= 127) continue;
      const d = distToBg[i];
      if (d < w + 0.75) {
        const cov = 1 - smoothstep(w - 0.75, w + 0.75, d);
        out[i] = Math.round((cov * alphaMask[i]) / 255 * 255);
      }
    }
  } else {
    // 'center': half outside, half inside
    const halfW = w / 2;
    const distToSubject = computeEuclideanDistanceTransform(
      alphaMask,
      width,
      height,
      true
    );
    const distToBg = computeEuclideanDistanceTransform(
      alphaMask,
      width,
      height,
      false
    );
    for (let i = 0; i < out.length; i++) {
      const isSubject = alphaMask[i] > 127;
      const d = isSubject ? distToBg[i] : distToSubject[i];
      if (d < halfW + 0.75) {
        const cov = 1 - smoothstep(halfW - 0.75, halfW + 0.75, d);
        out[i] = Math.round(cov * 255);
      }
    }
  }

  return out;
}
