import { describe, expect, test } from 'bun:test';
import {
  applyPolygonConstraint,
  composeFinalAlpha,
  computeMaskBoundingBox,
  getPolygonInteriorPoint,
  isPointInPolygon,
  magicEraseFloodFill,
  selectWholeObjectMaskIndex,
  sortMasksByArea,
  upsampleSamLogitsToNative,
} from '../maskProcessor';
import {
  computeEuclideanDistanceTransform,
  renderOutlineAlpha,
} from '../outlineRenderer';
import type { RawSamMasks } from '../../types/editor';

describe('maskProcessor', () => {
  test('upsampleSamLogitsToNative strips letterbox padding and outputs exact native dimensions', () => {
    const maskW = 4;
    const maskH = 4;
    const logits = new Float32Array(3 * maskW * maskH);
    // Fill mask 0 with positive logits on top-left 2x2 (which corresponds to valid region 512x512 of 1024x1024)
    logits[0 * maskW + 0] = 5;
    logits[0 * maskW + 1] = 5;
    logits[1 * maskW + 0] = 5;
    logits[1 * maskW + 1] = 5;
    // Negative elsewhere
    for (let i = 0; i < maskW * maskH; i++) {
      if (logits[i] === 0) logits[i] = -5;
    }

    const raw: RawSamMasks = {
      logits,
      maskWidth: maskW,
      maskHeight: maskH,
      reshapedWidth: 512,
      reshapedHeight: 512,
      inputSize: 1024,
      iouScores: [0.95, 0.5, 0.3],
    };

    const origW = 10;
    const origH = 10;
    const out = upsampleSamLogitsToNative(raw, 0, origW, origH);
    expect(out.length).toBe(origW * origH);
    // Top-left pixel should be foreground (255)
    expect(out[0]).toBe(255);
    // Bottom-right pixel inside valid 512x512 region is near background -> low alpha
    expect(out[origW * origH - 1]).toBeLessThan(20);
  });

  test('composeFinalAlpha combines aiAlpha + manualDelta and clamps 0..255', () => {
    const ai = new Uint8ClampedArray([0, 100, 200, 255]);
    const delta = new Int16Array([-50, 100, 100, -300]);
    const res = composeFinalAlpha(ai, delta, 2, 2, 0, 0);
    expect(Array.from(res)).toEqual([0, 200, 255, 0]);
  });

  test('selectWholeObjectMaskIndex prefers largest plausible mask over small high-IoU sub-part', () => {
    const maskW = 4;
    const maskH = 4;
    const plane = maskW * maskH;
    const logits = new Float32Array(3 * plane).fill(-5);
    // Mask 0: 2 pixels (sub-part, highest IoU 0.94)
    logits[0] = 5;
    logits[1] = 5;
    // Mask 1: 4 pixels (medium, IoU 0.90)
    for (let i = 0; i < 4; i++) logits[plane + i] = 5;
    // Mask 2: 10 pixels (whole object, IoU 0.88)
    for (let i = 0; i < 10; i++) logits[2 * plane + i] = 5;

    const raw: RawSamMasks = {
      logits,
      maskWidth: maskW,
      maskHeight: maskH,
      reshapedWidth: 1024,
      reshapedHeight: 1024,
      inputSize: 1024,
      iouScores: [0.94, 0.9, 0.88],
    };

    expect(selectWholeObjectMaskIndex(raw)).toBe(2);
  });

  test('sortMasksByArea orders masks ascending (Part, Object, Full) and selectWholeObjectMaskIndex works with low-IoU SAM2 scores', () => {
    const maskW = 4;
    const maskH = 4;
    const plane = maskW * maskH;
    const logits = new Float32Array(3 * plane).fill(-5);
    // Mask 0: 8 pixels (largest, IoU 0.21 — like SAM2.1 whole person)
    for (let i = 0; i < 8; i++) logits[i] = 5;
    // Mask 1: 1 pixel (smallest, IoU 0.17)
    logits[plane] = 5;
    // Mask 2: 3 pixels (medium, IoU 0.35)
    for (let i = 0; i < 3; i++) logits[2 * plane + i] = 5;

    const raw: RawSamMasks = {
      logits,
      maskWidth: maskW,
      maskHeight: maskH,
      reshapedWidth: 1024,
      reshapedHeight: 1024,
      inputSize: 1024,
      iouScores: [0.21, 0.17, 0.35],
    };

    const sorted = sortMasksByArea(raw);
    expect(sorted.iouScores).toEqual([0.17, 0.35, 0.21]);
    expect(selectWholeObjectMaskIndex(sorted)).toBe(2);
  });

  test('computeMaskBoundingBox returns tight bounds', () => {
    const alpha = new Uint8ClampedArray(25); // 5x5
    alpha[1 * 5 + 2] = 255; // (2, 1)
    alpha[3 * 5 + 4] = 200; // (4, 3)
    const bbox = computeMaskBoundingBox(alpha, 5, 5);
    expect(bbox).toEqual({ x: 2, y: 1, width: 3, height: 3 });
  });

  test('polygon helpers detect interior points and constrain alpha outside polygon', () => {
    // L-shaped concave polygon where centroid is outside
    const poly = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 2 },
      { x: 2, y: 2 },
      { x: 2, y: 10 },
      { x: 0, y: 10 },
    ];
    const pt = getPolygonInteriorPoint(poly);
    expect(isPointInPolygon(pt.x, pt.y, poly)).toBe(true);

    const alpha = new Uint8ClampedArray([255, 255, 255, 255]);
    const polyMask = new Uint8ClampedArray([255, 0, 128, 0]);
    const constrained = applyPolygonConstraint(alpha, polyMask);
    expect(Array.from(constrained)).toEqual([255, 0, 128, 0]);
  });

  test('magicEraseFloodFill erases connected matching color pixels only', () => {
    // 3x3 image: top row & middle-left are white (255,255,255), rest are black (0,0,0)
    const w = 3;
    const h = 3;
    const rgb = new Uint8ClampedArray(w * h * 4);
    const ai = new Uint8ClampedArray(w * h).fill(255);
    const delta = new Int16Array(w * h);

    const whiteIndices = [0, 1, 2, 3];
    for (const idx of whiteIndices) {
      rgb[idx * 4] = 255;
      rgb[idx * 4 + 1] = 255;
      rgb[idx * 4 + 2] = 255;
      rgb[idx * 4 + 3] = 255;
    }

    const erased = magicEraseFloodFill(rgb, ai, delta, w, h, 0, 0, 20);
    expect(erased).toBe(4);
    expect(delta[0]).toBe(-255);
    expect(delta[3]).toBe(-255);
    expect(delta[4]).toBe(0);
  });
});

describe('outlineRenderer (2D EDT)', () => {
  test('computeEuclideanDistanceTransform computes exact Euclidean distances', () => {
    // 5x5 with single foreground pixel at (2, 2)
    const alpha = new Uint8ClampedArray(25);
    alpha[2 * 5 + 2] = 255;

    const dist = computeEuclideanDistanceTransform(alpha, 5, 5, true);
    expect(dist[2 * 5 + 2]).toBeCloseTo(0, 5);
    expect(dist[2 * 5 + 3]).toBeCloseTo(1, 5);
    expect(dist[0]).toBeCloseTo(Math.hypot(2, 2), 4);
  });

  test('renderOutlineAlpha produces smooth outside outline', () => {
    const alpha = new Uint8ClampedArray(11 * 11);
    alpha[5 * 11 + 5] = 255;

    const outline = renderOutlineAlpha(alpha, 11, 11, {
      enabled: true,
      width: 2,
      color: '#ffffff',
      position: 'outside',
    });

    expect(outline).not.toBeNull();
    if (!outline) return;
    // Distance 1 from center -> inside width 2 -> 255
    expect(outline[5 * 11 + 6]).toBe(255);
    // Distance 4 from center -> outside width 2 -> 0
    expect(outline[5 * 11 + 9]).toBe(0);
  });
});
