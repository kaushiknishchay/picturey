import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Eye,
  ImagePlus,
  Layers,
  Loader2,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { renderStyledCutout } from '../../engine/compositor';
import { magicEraseFloodFill, paintBrushDab } from '../../engine/maskProcessor';
import { useEditorStore } from '../../store/useEditorStore';
import type { PromptBox } from '../../types/editor';
import { isSupportedImageFile } from '../../utils/imageLoader';

export const SegmentationCanvas: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const styledCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const brushCursorRef = useRef<HTMLDivElement | null>(null);
  const workRgbRef = useRef<Uint8ClampedArray | null>(null);
  const brushImgDataRef = useRef<ImageData | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const {
    workBitmap,
    workWidth,
    workHeight,
    embeddingReady,
    workerStatus,
    isDecodingFile,
    activeTool,
    pointLabelMode,
    brushSize,
    brushHardness,
    magicTolerance,
    promptPoints,
    promptBox,
    promptPolygon,
    granularity,
    rawMasks,
    hoverAlpha,
    aiAlpha,
    manualDelta,
    finalAlpha,
    maskVersion,
    style,
    eyedropperTarget,
    loadImageFile,
    setPointLabelMode,
    setActiveTool,
    setGranularity,
    addPromptPoint,
    setPromptBox,
    setPromptPolygon,
    requestHoverPreview,
    clearHoverPreview,
    pushHistorySnapshot,
    commitManualDelta,
    setEyedropperTarget,
    updateOutline,
    updateBackground,
    updateShadow,
  } = useEditorStore();

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [viewMode, setViewMode] = useState<'overlay' | 'cutout'>('overlay');
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(
    null
  );
  const [dragBox, setDragBox] = useState<PromptBox | null>(null);
  const [polyPoints, setPolyPoints] = useState<{ x: number; y: number }[]>([]);

  const isPanningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const isDrawingBoxRef = useRef(false);
  const boxStartRef = useRef({ x: 0, y: 0 });
  const isFreehandPolyRef = useRef(false);
  const polyDragStartCountRef = useRef(0);
  const polyLastPtRef = useRef<{ x: number; y: number } | null>(null);
  const isBrushingRef = useRef(false);
  const workingDeltaRef = useRef<Int16Array | null>(null);
  const lastBrushPtRef = useRef<{ x: number; y: number } | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map()
  );
  const pinchStateRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
  } | null>(null);

  // Clear in-progress polygon if user switches tool or presses Escape/Enter/Backspace
  useEffect(() => {
    if (activeTool !== 'polygon_select') {
      setPolyPoints([]);
    }
  }, [activeTool]);

  useEffect(() => {
    if (activeTool !== 'polygon_select' || polyPoints.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPolyPoints([]);
      } else if (e.key === 'Backspace') {
        setPolyPoints((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter' && polyPoints.length >= 3) {
        setPromptPolygon(polyPoints);
        setPolyPoints([]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, polyPoints, setPromptPolygon]);

  // Fit image to viewport on new image load
  const fitToViewport = useCallback(() => {
    const container = containerRef.current;
    if (!container || workWidth === 0 || workHeight === 0) return;
    const rect = container.getBoundingClientRect();
    const pad = 48;
    const scale = Math.min(
      (rect.width - pad) / workWidth,
      (rect.height - pad) / workHeight,
      1
    );
    const safeScale = Math.max(0.05, scale);
    setZoom(safeScale);
    setPan({
      x: (rect.width - workWidth * safeScale) / 2,
      y: (rect.height - workHeight * safeScale) / 2,
    });
  }, [workWidth, workHeight]);

  useEffect(() => {
    fitToViewport();
  }, [fitToViewport]);

  // Spacebar pan listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Cache workBitmap RGBA bytes once per image for instant 60fps brush & magic erase
  useEffect(() => {
    if (!workBitmap || workWidth === 0 || workHeight === 0) {
      workRgbRef.current = null;
      return;
    }
    const c = document.createElement('canvas');
    c.width = workWidth;
    c.height = workHeight;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.drawImage(workBitmap, 0, 0, workWidth, workHeight);
      workRgbRef.current = ctx.getImageData(0, 0, workWidth, workHeight).data;
    }
    c.width = 0;
    c.height = 0;
  }, [workBitmap, workWidth, workHeight]);

  // Clear hover timer & release offscreen canvas GPU buffers on unmount
  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
      if (styledCanvasRef.current) {
        styledCanvasRef.current.width = 0;
        styledCanvasRef.current.height = 0;
        styledCanvasRef.current = null;
      }
      if (hoverOverlayCanvasRef.current) {
        hoverOverlayCanvasRef.current.width = 0;
        hoverOverlayCanvasRef.current.height = 0;
        hoverOverlayCanvasRef.current = null;
      }
    };
  }, []);

  // Re-render styled cutout offscreen canvas when mask or style changes
  useEffect(() => {
    if (!workBitmap || !finalAlpha || workWidth === 0 || workHeight === 0) {
      styledCanvasRef.current = null;
      return;
    }
    let hasPixels = false;
    for (let i = 0; i < finalAlpha.length; i++) {
      if (finalAlpha[i] > 0) {
        hasPixels = true;
        break;
      }
    }
    if (!hasPixels) {
      styledCanvasRef.current = null;
      return;
    }
    styledCanvasRef.current = renderStyledCutout(
      workBitmap,
      finalAlpha,
      workWidth,
      workHeight,
      style
    );
  }, [workBitmap, finalAlpha, maskVersion, style, workWidth, workHeight]);

  // Re-render hover overlay offscreen canvas when hoverAlpha updates
  useEffect(() => {
    if (!hoverAlpha || workWidth === 0 || workHeight === 0) {
      hoverOverlayCanvasRef.current = null;
      return;
    }
    const c = document.createElement('canvas');
    c.width = workWidth;
    c.height = workHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const imgData = ctx.createImageData(workWidth, workHeight);
    const data = imgData.data;
    const len = workWidth * workHeight;
    for (let i = 0; i < len; i++) {
      const a = hoverAlpha[i];
      if (a > 20) {
        const p = i * 4;
        data[p] = 59;
        data[p + 1] = 130;
        data[p + 2] = 246;
        data[p + 3] = Math.round((a / 255) * 90); // ~0.35 opacity
      }
    }
    ctx.putImageData(imgData, 0, 0);
    hoverOverlayCanvasRef.current = c;
  }, [hoverAlpha, workWidth, workHeight]);

  // Paint the display canvas
  useEffect(() => {
    const canvas = displayCanvasRef.current;
    if (!canvas || !workBitmap) return;
    canvas.width = workWidth;
    canvas.height = workHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, workWidth, workHeight);

    if (!showOriginal && styledCanvasRef.current) {
      if (viewMode === 'overlay' && style.background.type === 'transparent') {
        // Dimmed original photo behind full-brightness cutout so user can see unselected parts
        ctx.save();
        ctx.globalAlpha = 0.32;
        ctx.drawImage(workBitmap, 0, 0);
        ctx.restore();
      }
      ctx.drawImage(styledCanvasRef.current, 0, 0);
      if (hoverOverlayCanvasRef.current) {
        ctx.drawImage(hoverOverlayCanvasRef.current, 0, 0);
      }
    } else {
      ctx.drawImage(workBitmap, 0, 0);
      if (!showOriginal && hoverOverlayCanvasRef.current) {
        ctx.drawImage(hoverOverlayCanvasRef.current, 0, 0);
      }
    }
  }, [
    workBitmap,
    workWidth,
    workHeight,
    showOriginal,
    viewMode,
    finalAlpha,
    hoverAlpha,
    style,
    maskVersion,
  ]);

  const screenToImage = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  const sampleColorAt = (ix: number, iy: number): string | null => {
    if (!workBitmap) return null;
    const x = Math.min(workWidth - 1, Math.max(0, Math.floor(ix)));
    const y = Math.min(workHeight - 1, Math.max(0, Math.floor(iy)));
    if (!sampleCanvasRef.current) {
      sampleCanvasRef.current = document.createElement('canvas');
      sampleCanvasRef.current.width = 1;
      sampleCanvasRef.current.height = 1;
    }
    const ctx = sampleCanvasRef.current.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(workBitmap, x, y, 1, 1, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return (
      '#' +
      [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')
    );
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (!workBitmap) return;
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;

    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.min(16, Math.max(0.05, zoom * factor));
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const ix = (mx - pan.x) / zoom;
    const iy = (my - pan.y) / zoom;

    setZoom(nextZoom);
    setPan({
      x: mx - ix * nextZoom,
      y: my - iy * nextZoom,
    });
  };

  const updateBrushDirtyRect = (
    xMin: number,
    yMin: number,
    xMax: number,
    yMax: number
  ) => {
    const canvas = displayCanvasRef.current;
    const imgData = brushImgDataRef.current;
    const delta = workingDeltaRef.current;
    if (!canvas || !imgData || !delta) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isOverlay =
      viewMode === 'overlay' && style.background.type === 'transparent';
    const data = imgData.data;

    for (let y = yMin; y <= yMax; y++) {
      const row = y * workWidth;
      for (let x = xMin; x <= xMax; x++) {
        const idx = row + x;
        const base = aiAlpha ? aiAlpha[idx] : 0;
        const a = Math.max(0, Math.min(255, base + delta[idx]));
        data[idx * 4 + 3] = isOverlay ? Math.round(82 + (173 * a) / 255) : a;
      }
    }

    ctx.putImageData(
      imgData,
      0,
      0,
      xMin,
      yMin,
      xMax - xMin + 1,
      yMax - yMin + 1
    );
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!workBitmap) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two-finger pinch-to-zoom / pan
    if (activePointersRef.current.size === 2) {
      isPanningRef.current = false;
      isDrawingBoxRef.current = false;
      isBrushingRef.current = false;
      setDragBox(null);
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      pinchStateRef.current = { dist, midX, midY };
      return;
    }

    if (activePointersRef.current.size > 2) return;

    // Middle-click, Hand tool, or Spacebar => Pan
    if (e.button === 1 || activeTool === 'hand' || spacePressed) {
      isPanningRef.current = true;
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      return;
    }

    const pt = screenToImage(e.clientX, e.clientY);
    const inside =
      pt.x >= 0 && pt.x <= workWidth && pt.y >= 0 && pt.y <= workHeight;

    // Eyedropper mode
    if (eyedropperTarget && inside) {
      const hex = sampleColorAt(pt.x, pt.y);
      if (hex) {
        if (eyedropperTarget === 'outline') updateOutline({ color: hex });
        if (eyedropperTarget === 'solid_bg')
          updateBackground({ solidColor: hex });
        if (eyedropperTarget === 'shadow') updateShadow({ color: hex });
      }
      setEyedropperTarget(null);
      return;
    }

    if (!inside) return;

    if (activeTool === 'smart_click') {
      if (!embeddingReady) return;
      const isNegative =
        e.button === 2 || e.altKey || pointLabelMode === 0;
      addPromptPoint({
        x: pt.x,
        y: pt.y,
        label: isNegative ? 0 : 1,
      });
    } else if (activeTool === 'box_select') {
      if (!embeddingReady) return;
      isDrawingBoxRef.current = true;
      boxStartRef.current = pt;
      setDragBox({ x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
    } else if (activeTool === 'polygon_select') {
      if (!embeddingReady) return;
      if (e.detail >= 2 && polyPoints.length >= 3) {
        isFreehandPolyRef.current = false;
        setPromptPolygon(polyPoints);
        setPolyPoints([]);
        return;
      }
      if (polyPoints.length >= 3) {
        const first = polyPoints[0];
        const distToFirst = Math.hypot(pt.x - first.x, pt.y - first.y);
        if (distToFirst <= 14 / zoom) {
          isFreehandPolyRef.current = false;
          setPromptPolygon(polyPoints);
          setPolyPoints([]);
          return;
        }
      }
      isFreehandPolyRef.current = true;
      polyDragStartCountRef.current = polyPoints.length;
      polyLastPtRef.current = pt;
      setPolyPoints((prev) => [...prev, { x: pt.x, y: pt.y }]);
    } else if (activeTool === 'magic_erase') {
      const rgbData = workRgbRef.current;
      if (!rgbData) return;
      pushHistorySnapshot();
      const delta = manualDelta
        ? new Int16Array(manualDelta)
        : new Int16Array(workWidth * workHeight);
      magicEraseFloodFill(
        rgbData,
        aiAlpha,
        delta,
        workWidth,
        workHeight,
        pt.x,
        pt.y,
        magicTolerance
      );
      commitManualDelta(delta);
    } else if (
      activeTool === 'brush_restore' ||
      activeTool === 'brush_erase'
    ) {
      pushHistorySnapshot();
      isBrushingRef.current = true;
      const delta = manualDelta
        ? new Int16Array(manualDelta)
        : new Int16Array(workWidth * workHeight);
      workingDeltaRef.current = delta;
      lastBrushPtRef.current = pt;

      // Prepare single ImageData buffer for zero-allocation dirty-rect painting
      const rgb = workRgbRef.current;
      const canvas = displayCanvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (rgb && canvas && ctx) {
        const imgData = ctx.createImageData(workWidth, workHeight);
        imgData.data.set(rgb);
        const isOverlay =
          viewMode === 'overlay' && style.background.type === 'transparent';
        const len = workWidth * workHeight;
        for (let i = 0; i < len; i++) {
          const base = aiAlpha ? aiAlpha[i] : 0;
          const a = Math.max(0, Math.min(255, base + delta[i]));
          imgData.data[i * 4 + 3] = isOverlay
            ? Math.round(82 + (173 * a) / 255)
            : a;
        }
        brushImgDataRef.current = imgData;
        ctx.putImageData(imgData, 0, 0);
      }

      const isExcludeBrush =
        activeTool === 'brush_erase' || e.altKey || e.button === 2;
      paintBrushDab(
        delta,
        aiAlpha,
        workWidth,
        workHeight,
        pt.x,
        pt.y,
        brushSize,
        brushHardness,
        isExcludeBrush ? 'erase' : 'restore'
      );
      const rCeil = Math.ceil(brushSize / 2) + 1;
      updateBrushDirtyRect(
        Math.max(0, Math.floor(pt.x - rCeil)),
        Math.max(0, Math.floor(pt.y - rCeil)),
        Math.min(workWidth - 1, Math.ceil(pt.x + rCeil)),
        Math.min(workHeight - 1, Math.ceil(pt.y + rCeil))
      );
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!workBitmap) return;

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
    }

    // Handle two-finger pinch-to-zoom & pan
    if (activePointersRef.current.size === 2 && pinchStateRef.current) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;

      const prev = pinchStateRef.current;
      const scaleFactor = prev.dist > 0 ? dist / prev.dist : 1;
      const nextZoom = Math.min(16, Math.max(0.05, zoom * scaleFactor));

      const localPrevMidX = prev.midX - rect.left;
      const localPrevMidY = prev.midY - rect.top;
      const localMidX = midX - rect.left;
      const localMidY = midY - rect.top;

      const ix = (localPrevMidX - pan.x) / zoom;
      const iy = (localPrevMidY - pan.y) / zoom;

      setZoom(nextZoom);
      setPan({
        x: localMidX - ix * nextZoom,
        y: localMidY - iy * nextZoom,
      });
      pinchStateRef.current = { dist, midX, midY };
      return;
    }

    const pt = screenToImage(e.clientX, e.clientY);

    // Move brush cursor directly via DOM ref for zero React re-render overhead
    if (brushCursorRef.current) {
      brushCursorRef.current.style.left = `${pt.x}px`;
      brushCursorRef.current.style.top = `${pt.y}px`;
      brushCursorRef.current.style.display = 'block';
    }

    if (activeTool === 'polygon_select') {
      setCursorPos(pt);
    }

    if (isPanningRef.current) {
      setPan({
        x: panStartRef.current.panX + (e.clientX - panStartRef.current.x),
        y: panStartRef.current.panY + (e.clientY - panStartRef.current.y),
      });
      return;
    }

    if (isDrawingBoxRef.current) {
      setDragBox({
        x1: boxStartRef.current.x,
        y1: boxStartRef.current.y,
        x2: pt.x,
        y2: pt.y,
      });
      return;
    }

    if (isFreehandPolyRef.current && polyLastPtRef.current) {
      const dist = Math.hypot(
        pt.x - polyLastPtRef.current.x,
        pt.y - polyLastPtRef.current.y
      );
      if (dist >= 10 / zoom) {
        polyLastPtRef.current = pt;
        setPolyPoints((prev) => [...prev, { x: pt.x, y: pt.y }]);
      }
      return;
    }

    if (isBrushingRef.current && workingDeltaRef.current) {
      const delta = workingDeltaRef.current;
      const prev = lastBrushPtRef.current ?? pt;
      const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
      const step = Math.max(1, brushSize * 0.2);
      const steps = Math.max(1, Math.ceil(dist / step));
      const mode =
        activeTool === 'brush_erase' || e.altKey || e.buttons === 2
          ? 'erase'
          : 'restore';

      const rCeil = Math.ceil(brushSize / 2) + 1;
      let dXMin = workWidth - 1;
      let dYMin = workHeight - 1;
      let dXMax = 0;
      let dYMax = 0;

      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const ix = prev.x + (pt.x - prev.x) * t;
        const iy = prev.y + (pt.y - prev.y) * t;
        paintBrushDab(
          delta,
          aiAlpha,
          workWidth,
          workHeight,
          ix,
          iy,
          brushSize,
          brushHardness,
          mode
        );
        dXMin = Math.min(dXMin, Math.max(0, Math.floor(ix - rCeil)));
        dYMin = Math.min(dYMin, Math.max(0, Math.floor(iy - rCeil)));
        dXMax = Math.max(dXMax, Math.min(workWidth - 1, Math.ceil(ix + rCeil)));
        dYMax = Math.max(dYMax, Math.min(workHeight - 1, Math.ceil(iy + rCeil)));
      }
      lastBrushPtRef.current = pt;
      if (dXMax >= dXMin && dYMax >= dYMin) {
        updateBrushDirtyRect(dXMin, dYMin, dXMax, dYMax);
      }
      return;
    }

    // Hover preview debounce (~30ms) - mouse only, works before & after adding points
    if (
      e.pointerType === 'mouse' &&
      activeTool === 'smart_click' &&
      embeddingReady &&
      pt.x >= 0 &&
      pt.x <= workWidth &&
      pt.y >= 0 &&
      pt.y <= workHeight
    ) {
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = window.setTimeout(() => {
        requestHoverPreview(pt.x, pt.y);
      }, 30);
    } else {
      clearHoverPreview();
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
    if (isPanningRef.current) {
      isPanningRef.current = false;
    }
    if (isDrawingBoxRef.current) {
      isDrawingBoxRef.current = false;
      const pt = screenToImage(e.clientX, e.clientY);
      const box = {
        x1: Math.max(0, Math.min(workWidth, boxStartRef.current.x)),
        y1: Math.max(0, Math.min(workHeight, boxStartRef.current.y)),
        x2: Math.max(0, Math.min(workWidth, pt.x)),
        y2: Math.max(0, Math.min(workHeight, pt.y)),
      };
      setDragBox(null);
      if (
        Math.abs(box.x2 - box.x1) > 4 &&
        Math.abs(box.y2 - box.y1) > 4
      ) {
        setPromptBox(box);
      }
    }
    if (isFreehandPolyRef.current) {
      isFreehandPolyRef.current = false;
      polyLastPtRef.current = null;
      // If user dragged freehand from empty state and drew >= 6 points, auto-close & run
      if (polyDragStartCountRef.current === 0 && polyPoints.length >= 6) {
        setPromptPolygon(polyPoints);
        setPolyPoints([]);
      }
    }
    if (isBrushingRef.current) {
      isBrushingRef.current = false;
      brushImgDataRef.current = null;
      const finalDelta = workingDeltaRef.current;
      workingDeltaRef.current = null;
      lastBrushPtRef.current = null;
      if (finalDelta) {
        commitManualDelta(finalDelta);
      }
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file && isSupportedImageFile(file)) {
      void loadImageFile(file);
    }
  };

  const activeBox = dragBox ?? promptBox;
  const isBrush =
    activeTool === 'brush_restore' || activeTool === 'brush_erase';

  let cursorClass = 'cursor-crosshair';
  if (eyedropperTarget) cursorClass = 'cursor-crosshair';
  else if (activeTool === 'hand' || spacePressed) cursorClass = 'cursor-grab';
  else if (isBrush) cursorClass = 'cursor-none';

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={() => {
        setCursorPos(null);
        if (brushCursorRef.current) {
          brushCursorRef.current.style.display = 'none';
        }
        clearHoverPreview();
      }}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={handleDrop}
      className={`relative flex-1 h-full overflow-hidden checkerboard-bg touch-none ${
        workBitmap ? cursorClass : ''
      }`}
    >
      {/* Empty Landing Dropzone */}
      {!workBitmap && (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.heic,.heif"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void loadImageFile(f);
            }}
          />
          <div
            onClick={() => fileInputRef.current?.click()}
            className={`max-w-md w-full rounded-2xl border-2 border-dashed p-10 text-center transition-all cursor-pointer ${
              isDraggingFile
                ? 'border-blue-400 bg-blue-500/10 scale-[1.01]'
                : 'border-slate-700 bg-slate-900/80 hover:border-slate-500'
            }`}
          >
            <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400">
              <ImagePlus className="w-7 h-7" />
            </div>
            <h1 className="text-lg font-semibold text-slate-100 mb-1.5">
              {isDecodingFile
                ? 'Decoding image...'
                : 'Drop an image to start cutting'}
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed mb-4">
              Supports PNG, JPG, WebP, and HEIC/HEIF. Drop a file, click below,
              or press <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono">Ctrl+V</kbd> to paste.
            </p>
            <span className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors">
              Select Local Image
            </span>
          </div>
        </div>
      )}

      {/* Transformed Image & Overlays */}
      {workBitmap && (
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            width: workWidth,
            height: workHeight,
          }}
          className="absolute top-0 left-0 pointer-events-none"
        >
          <canvas
            ref={displayCanvasRef}
            className="block shadow-2xl"
            style={{ width: workWidth, height: workHeight }}
          />

          {/* Box Prompt Overlay */}
          {activeBox && !promptPolygon && (
            <div
              style={{
                left: Math.min(activeBox.x1, activeBox.x2),
                top: Math.min(activeBox.y1, activeBox.y2),
                width: Math.abs(activeBox.x2 - activeBox.x1),
                height: Math.abs(activeBox.y2 - activeBox.y1),
                borderWidth: Math.max(1.5, 2 / zoom),
              }}
              className="absolute border-blue-400 border-dashed bg-blue-500/10"
            />
          )}

          {/* Polygon Prompt Overlay (in-progress or completed) */}
          {(polyPoints.length > 0 || (promptPolygon && promptPolygon.length >= 3)) && (
            <svg
              width={workWidth}
              height={workHeight}
              viewBox={`0 0 ${workWidth} ${workHeight}`}
              className="absolute inset-0 overflow-visible pointer-events-none"
            >
              {polyPoints.length > 0 ? (
                <>
                  <polyline
                    points={polyPoints.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke="#60a5fa"
                    strokeWidth={2 / zoom}
                    strokeLinejoin="round"
                  />
                  {cursorPos && (
                    <line
                      x1={polyPoints[polyPoints.length - 1].x}
                      y1={polyPoints[polyPoints.length - 1].y}
                      x2={cursorPos.x}
                      y2={cursorPos.y}
                      stroke="#93c5fd"
                      strokeWidth={1.5 / zoom}
                      strokeDasharray={`${4 / zoom} ${4 / zoom}`}
                    />
                  )}
                  {polyPoints.map((p, idx) => (
                    <circle
                      key={idx}
                      cx={p.x}
                      cy={p.y}
                      r={(idx === 0 && polyPoints.length >= 3 ? 6 : 4) / zoom}
                      fill={idx === 0 && polyPoints.length >= 3 ? '#10b981' : '#3b82f6'}
                      stroke="#ffffff"
                      strokeWidth={1.5 / zoom}
                    />
                  ))}
                </>
              ) : (
                promptPolygon && (
                  <polygon
                    points={promptPolygon.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="rgba(59, 130, 246, 0.06)"
                    stroke="#60a5fa"
                    strokeWidth={1.5 / zoom}
                    strokeDasharray={`${5 / zoom} ${4 / zoom}`}
                  />
                )
              )}
            </svg>
          )}

          {/* Prompt Points Overlay */}
          {promptPoints.map((pt, i) => (
            <div
              key={i}
              style={{
                left: pt.x,
                top: pt.y,
                width: 12 / zoom,
                height: 12 / zoom,
                borderWidth: 2 / zoom,
                transform: 'translate(-50%, -50%)',
              }}
              className={`absolute rounded-full border-white shadow ${
                pt.label === 1 ? 'bg-emerald-500' : 'bg-red-500'
              }`}
            />
          ))}

          {/* Brush Cursor (DOM-ref positioned for zero React re-renders) */}
          {isBrush && !spacePressed && (
            <div
              ref={brushCursorRef}
              style={{
                display: 'none',
                width: brushSize,
                height: brushSize,
                borderWidth: Math.max(1, 1.5 / zoom),
                transform: 'translate(-50%, -50%)',
              }}
              className={`absolute rounded-full pointer-events-none ${
                activeTool === 'brush_restore'
                  ? 'border-emerald-400 bg-emerald-400/10'
                  : 'border-red-400 bg-red-400/10'
              }`}
            />
          )}
        </div>
      )}

      {/* Eyedropper Banner */}
      {eyedropperTarget && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-blue-600 text-white text-xs font-medium px-3 py-1.5 rounded-full shadow-lg pointer-events-none whitespace-nowrap">
          Tap anywhere on the image to sample color
        </div>
      )}

      {/* Top Floating Selection Controls (Include/Exclude + Polygon Finish + Selection Scope) */}
      {workBitmap &&
        !eyedropperTarget &&
        (activeTool === 'smart_click' ||
          activeTool === 'brush_restore' ||
          activeTool === 'brush_erase' ||
          polyPoints.length > 0 ||
          rawMasks) && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-10 max-w-[94vw] overflow-x-auto flex items-center gap-1.5 bg-slate-900/90 border border-slate-700 rounded-full p-1 shadow-lg text-xs whitespace-nowrap"
        >
          {polyPoints.length > 0 && (
            <div className="flex items-center gap-1 px-1">
              <span className="text-[11px] text-slate-300 px-1.5">
                {polyPoints.length} pt{polyPoints.length === 1 ? '' : 's'}
              </span>
              <button
                onClick={() => {
                  if (polyPoints.length >= 3) {
                    setPromptPolygon(polyPoints);
                    setPolyPoints([]);
                  }
                }}
                disabled={polyPoints.length < 3}
                className="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-medium cursor-pointer"
              >
                Select Inside
              </button>
              <button
                onClick={() => setPolyPoints([])}
                className="px-2.5 py-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
          {(activeTool === 'smart_click' ||
            activeTool === 'brush_restore' ||
            activeTool === 'brush_erase') && (
            <div className="flex items-center">
              <button
                onClick={() =>
                  activeTool === 'smart_click'
                    ? setPointLabelMode(1)
                    : setActiveTool('brush_restore')
                }
                className={`px-2.5 sm:px-3 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                  (activeTool === 'smart_click' && pointLabelMode === 1) ||
                  activeTool === 'brush_restore'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                + Include
              </button>
              <button
                onClick={() =>
                  activeTool === 'smart_click'
                    ? setPointLabelMode(0)
                    : setActiveTool('brush_erase')
                }
                className={`px-2.5 sm:px-3 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                  (activeTool === 'smart_click' && pointLabelMode === 0) ||
                  activeTool === 'brush_erase'
                    ? 'bg-red-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                − Exclude
              </button>
            </div>
          )}

          {(activeTool === 'smart_click' ||
            activeTool === 'brush_restore' ||
            activeTool === 'brush_erase') &&
            rawMasks && <div className="w-px h-4 bg-slate-700 mx-0.5" />}

          {rawMasks && (
            <div className="flex items-center gap-0.5 pr-0.5">
              <span className="text-[11px] text-slate-400 pl-1.5 pr-1 hidden sm:inline">
                Scope:
              </span>
              {(
                [
                  [0, 'Part'],
                  [1, 'Object'],
                  [2, 'Full'],
                ] as const
              ).map(([idx, label]) => (
                <button
                  key={idx}
                  onClick={() => setGranularity(idx)}
                  title={`Select ${label} level`}
                  className={`px-2.5 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                    granularity === idx
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Decoding / Selecting Feedback Pill */}
      {workerStatus === 'decoding' && (
        <div className="absolute bottom-14 sm:bottom-3 left-3 z-20 flex items-center gap-2 bg-blue-600/95 text-white text-xs font-medium px-3 py-1.5 rounded-full shadow-lg pointer-events-none">
          <Loader2 className="w-3.5 h-3.5 animate-spin will-change-transform" />
          <span>Selecting object...</span>
        </div>
      )}

      {/* Floating Bottom-Right Viewport Controls */}
      {workBitmap && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-3 right-3 flex items-center gap-1 bg-slate-900/90 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-300 shadow-lg"
        >
          {finalAlpha && (
            <>
              <button
                onClick={() =>
                  setViewMode((m) => (m === 'overlay' ? 'cutout' : 'overlay'))
                }
                className={`flex items-center gap-1 px-2 py-1 rounded cursor-pointer transition-colors ${
                  viewMode === 'overlay'
                    ? 'bg-blue-600/25 text-blue-300 border border-blue-500/40'
                    : 'hover:bg-slate-800 text-slate-300'
                }`}
                title="Toggle Overlay (see unselected parts) vs Cutout-only view"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>{viewMode === 'overlay' ? 'Overlay' : 'Cutout'}</span>
              </button>
              <button
                onPointerDown={() => setShowOriginal(true)}
                onPointerUp={() => setShowOriginal(false)}
                onPointerLeave={() => setShowOriginal(false)}
                className="flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 text-slate-200 cursor-pointer"
                title="Hold to view original image"
              >
                <Eye className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Original</span>
              </button>
              <div className="w-px h-4 bg-slate-700 mx-0.5" />
            </>
          )}
          <button
            onClick={() => setZoom((z) => Math.max(0.05, z / 1.25))}
            className="p-1 rounded hover:bg-slate-800 cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[11px] w-11 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom((z) => Math.min(16, z * 1.25))}
            className="p-1 rounded hover:bg-slate-800 cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={fitToViewport}
            className="p-1 rounded hover:bg-slate-800 cursor-pointer"
            title="Fit to Screen"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
