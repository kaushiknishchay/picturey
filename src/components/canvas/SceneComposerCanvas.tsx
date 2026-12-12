import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  FlipHorizontal2,
  Maximize2,
  Trash2,
  Type,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { renderSceneComposition } from '../../engine/compositor';
import { useEditorStore } from '../../store/useEditorStore';
import type { LayerBlendMode, SceneAspectPreset } from '../../types/editor';

export function getSceneDimensions(
  aspect: SceneAspectPreset,
  origW: number,
  origH: number
): { width: number; height: number } {
  const baseW = origW || 1080;
  const baseH = origH || 1080;
  if (aspect === 'original') return { width: baseW, height: baseH };
  const maxDim = Math.max(baseW, baseH, 1080);
  if (aspect === '1:1') return { width: maxDim, height: maxDim };
  if (aspect === '4:5')
    return { width: Math.round(maxDim * 0.8), height: maxDim };
  if (aspect === '9:16') return { width: 1080, height: 1920 };
  if (aspect === 'yt_thumb') return { width: 1280, height: 720 };
  // 16:9
  return { width: maxDim, height: Math.round((maxDim * 9) / 16) };
}

export const SceneComposerCanvas: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const {
    imageWidth,
    imageHeight,
    sourceBitmap,
    style,
    cutouts,
    sceneAspect,
    sceneLayers,
    selectedLayerId,
    sceneTextLayers,
    selectedTextLayerId,
    setSceneAspect,
    selectSceneLayer,
    updateSceneLayer,
    bringLayerForward,
    sendLayerBackward,
    removeSceneLayer,
    addSceneTextLayer,
    updateSceneTextLayer,
    selectSceneTextLayer,
    removeSceneTextLayer,
  } = useEditorStore();

  const { width: sceneW, height: sceneH } = useMemo(
    () => getSceneDimensions(sceneAspect, imageWidth, imageHeight),
    [sceneAspect, imageWidth, imageHeight]
  );

  const [zoom, setZoom] = useState(0.5);
  const [pan, setPan] = useState({ x: 40, y: 40 });
  const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean }>({
    x: false,
    y: false,
  });
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map()
  );
  const pinchStateRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
  } | null>(null);

  const interactionRef = useRef<
    | {
        type: 'move';
        kind: 'cutout' | 'text';
        layerId: string;
        startX: number;
        startY: number;
        origX: number;
        origY: number;
      }
    | {
        type: 'scale';
        layerId: string;
        cx: number;
        cy: number;
        startDist: number;
        origScaleX: number;
        origScaleY: number;
      }
    | {
        type: 'rotate';
        layerId: string;
        cx: number;
        cy: number;
        startAngle: number;
        origRot: number;
      }
    | {
        type: 'pan';
        startX: number;
        startY: number;
        origPanX: number;
        origPanY: number;
      }
    | null
  >(null);

  const fitToViewport = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const pad = 64;
    const scale = Math.min(
      (rect.width - pad) / sceneW,
      (rect.height - pad) / sceneH,
      1
    );
    const safeScale = Math.max(0.05, scale);
    setZoom(safeScale);
    setPan({
      x: (rect.width - sceneW * safeScale) / 2,
      y: (rect.height - sceneH * safeScale) / 2,
    });
  }, [sceneW, sceneH]);

  useEffect(() => {
    fitToViewport();
  }, [fitToViewport]);

  // Render scene composition
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const composed = renderSceneComposition(
      sceneW,
      sceneH,
      style.background,
      sourceBitmap,
      sceneLayers,
      cutouts,
      sceneTextLayers
    );
    canvas.width = sceneW;
    canvas.height = sceneH;
    const ctx = canvas.getContext('2d');
    ctx?.drawImage(composed, 0, 0);
  }, [
    sceneW,
    sceneH,
    style.background,
    sourceBitmap,
    sceneLayers,
    cutouts,
    sceneTextLayers,
  ]);

  const screenToScene = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  const selectedLayer = sceneLayers.find((l) => l.id === selectedLayerId);
  const selectedCutout = selectedLayer
    ? cutouts.find((c) => c.id === selectedLayer.cutoutId)
    : null;
  const selectedTextLayer = sceneTextLayers.find(
    (t) => t.id === selectedTextLayerId
  );

  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
      interactionRef.current = null;
      const pts = Array.from(activePointersRef.current.values());
      pinchStateRef.current = {
        dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      return;
    }

    if (e.button === 1) {
      interactionRef.current = {
        type: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
      };
      return;
    }

    const pt = screenToScene(e.clientX, e.clientY);

    // Hit test text layers first (top-to-bottom)
    const sortedTexts = [...sceneTextLayers].sort(
      (a, b) => b.zIndex - a.zIndex
    );
    for (const tl of sortedTexts) {
      const approxW = Math.max(80, tl.text.length * tl.fontSize * 0.6);
      const approxH = tl.fontSize * 1.4;
      if (
        pt.x >= tl.x - approxW / 2 &&
        pt.x <= tl.x + approxW / 2 &&
        pt.y >= tl.y - approxH / 2 &&
        pt.y <= tl.y + approxH / 2
      ) {
        selectSceneTextLayer(tl.id);
        interactionRef.current = {
          type: 'move',
          kind: 'text',
          layerId: tl.id,
          startX: pt.x,
          startY: pt.y,
          origX: tl.x,
          origY: tl.y,
        };
        return;
      }
    }

    // Hit test cutout layers top-to-bottom
    const sorted = [...sceneLayers].sort((a, b) => b.zIndex - a.zIndex);
    for (const layer of sorted) {
      const c = cutouts.find((item) => item.id === layer.cutoutId);
      if (!c) continue;
      const hw = (c.bbox.width * Math.abs(layer.scaleX)) / 2;
      const hh = (c.bbox.height * Math.abs(layer.scaleY)) / 2;
      if (
        pt.x >= layer.x - hw &&
        pt.x <= layer.x + hw &&
        pt.y >= layer.y - hh &&
        pt.y <= layer.y + hh
      ) {
        selectSceneLayer(layer.id);
        selectSceneTextLayer(null);
        useEditorStore.getState().selectSceneLayer(layer.id);
        interactionRef.current = {
          type: 'move',
          kind: 'cutout',
          layerId: layer.id,
          startX: pt.x,
          startY: pt.y,
          origX: layer.x,
          origY: layer.y,
        };
        return;
      }
    }

    selectSceneLayer(null);
    selectSceneTextLayer(null);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
    }

    if (activePointersRef.current.size === 2 && pinchStateRef.current) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const prev = pinchStateRef.current;
      const scaleFactor = prev.dist > 0 ? dist / prev.dist : 1;
      const nextZoom = Math.min(8, Math.max(0.05, zoom * scaleFactor));
      const ix = (prev.midX - rect.left - pan.x) / zoom;
      const iy = (prev.midY - rect.top - pan.y) / zoom;
      setZoom(nextZoom);
      setPan({
        x: midX - rect.left - ix * nextZoom,
        y: midY - rect.top - iy * nextZoom,
      });
      pinchStateRef.current = { dist, midX, midY };
      return;
    }

    const act = interactionRef.current;
    if (!act) return;

    if (act.type === 'pan') {
      setPan({
        x: act.origPanX + (e.clientX - act.startX),
        y: act.origPanY + (e.clientY - act.startY),
      });
      return;
    }

    const pt = screenToScene(e.clientX, e.clientY);
    if (act.type === 'move') {
      let nextX = act.origX + (pt.x - act.startX);
      let nextY = act.origY + (pt.y - act.startY);
      const snapThresh = 12 / zoom;
      const snapX = Math.abs(nextX - sceneW / 2) < snapThresh;
      const snapY = Math.abs(nextY - sceneH / 2) < snapThresh;
      if (snapX) nextX = sceneW / 2;
      if (snapY) nextY = sceneH / 2;
      setSnapGuides({ x: snapX, y: snapY });

      if (act.kind === 'text') {
        updateSceneTextLayer(act.layerId, { x: nextX, y: nextY });
      } else {
        updateSceneLayer(act.layerId, { x: nextX, y: nextY });
      }
    } else if (act.type === 'scale') {
      const dist = Math.max(10, Math.hypot(pt.x - act.cx, pt.y - act.cy));
      const ratio = dist / act.startDist;
      updateSceneLayer(act.layerId, {
        scaleX: Math.max(0.05, act.origScaleX * ratio),
        scaleY: Math.max(0.05, act.origScaleY * ratio),
      });
    } else if (act.type === 'rotate') {
      const angle = Math.atan2(pt.y - act.cy, pt.x - act.cx);
      updateSceneLayer(act.layerId, {
        rotation: act.origRot + (angle - act.startAngle),
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
    setSnapGuides({ x: false, y: false });
    interactionRef.current = null;
  };

  return (
    <div
      ref={containerRef}
      onWheel={(e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        setZoom((z) => Math.min(8, Math.max(0.05, z * factor)));
      }}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="relative flex-1 h-full overflow-hidden checkerboard-bg select-none touch-none"
    >
      {/* Top Floating Aspect & Layer Bar */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[94vw] overflow-x-auto flex items-center gap-1.5 sm:gap-2 bg-slate-900/95 border border-slate-700 rounded-xl px-2.5 sm:px-3 py-1.5 shadow-xl text-xs whitespace-nowrap"
      >
        <span className="text-slate-400">Artboard:</span>
        {(
          [
            ['original', 'Original'],
            ['1:1', '1:1'],
            ['4:5', '4:5'],
            ['16:9', '16:9'],
            ['9:16', '9:16'],
            ['yt_thumb', 'YT 720p'],
          ] as [SceneAspectPreset, string][]
        ).map(([preset, label]) => (
          <button
            key={preset}
            onClick={() => setSceneAspect(preset)}
            className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
              sceneAspect === preset
                ? 'bg-blue-600 text-white'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
        <span className="text-[11px] font-mono text-slate-500 pl-1">
          {sceneW}×{sceneH}
        </span>

        <div className="w-px h-4 bg-slate-700 mx-0.5" />
        <button
          onClick={() => addSceneTextLayer('Your Text')}
          title="Add Text Layer"
          className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
        >
          <Type className="w-3.5 h-3.5 text-blue-400" />
          <span>+ Text</span>
        </button>

        {selectedLayer && (
          <>
            <div className="w-px h-4 bg-slate-700 mx-1" />
            <label className="flex items-center gap-1 text-slate-400">
              <span>Opacity</span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={selectedLayer.opacity ?? 1}
                onChange={(e) =>
                  updateSceneLayer(selectedLayer.id, {
                    opacity: Number(e.target.value),
                  })
                }
                className="w-14 accent-blue-500 cursor-pointer"
              />
            </label>
            <select
              value={selectedLayer.blendMode ?? 'source-over'}
              onChange={(e) =>
                updateSceneLayer(selectedLayer.id, {
                  blendMode: e.target.value as LayerBlendMode,
                })
              }
              className="bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200 cursor-pointer"
              title="Layer Blend Mode"
            >
              <option value="source-over">Normal</option>
              <option value="multiply">Multiply</option>
              <option value="screen">Screen</option>
              <option value="overlay">Overlay</option>
            </select>
            <button
              onClick={() =>
                updateSceneLayer(selectedLayer.id, {
                  flipH: !selectedLayer.flipH,
                })
              }
              title="Flip Horizontal"
              className="p-1 rounded hover:bg-slate-800 text-slate-200 cursor-pointer"
            >
              <FlipHorizontal2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => bringLayerForward(selectedLayer.id)}
              title="Bring Forward"
              className="p-1 rounded hover:bg-slate-800 text-slate-200 cursor-pointer"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => sendLayerBackward(selectedLayer.id)}
              title="Send Backward"
              className="p-1 rounded hover:bg-slate-800 text-slate-200 cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => removeSceneLayer(selectedLayer.id)}
              title="Remove Layer"
              className="p-1 rounded hover:bg-red-600/20 text-red-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        {selectedTextLayer && (
          <>
            <div className="w-px h-4 bg-slate-700 mx-1" />
            <input
              type="text"
              value={selectedTextLayer.text}
              onChange={(e) =>
                updateSceneTextLayer(selectedTextLayer.id, {
                  text: e.target.value,
                })
              }
              className="w-28 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-slate-100 text-xs"
              placeholder="Text..."
            />
            <input
              type="color"
              value={selectedTextLayer.color}
              onChange={(e) =>
                updateSceneTextLayer(selectedTextLayer.id, {
                  color: e.target.value,
                })
              }
              className="w-6 h-6 rounded bg-transparent border border-slate-700 cursor-pointer"
            />
            <input
              type="range"
              min={18}
              max={240}
              value={selectedTextLayer.fontSize}
              onChange={(e) =>
                updateSceneTextLayer(selectedTextLayer.id, {
                  fontSize: Number(e.target.value),
                })
              }
              className="w-16 accent-blue-500 cursor-pointer"
              title="Font Size"
            />
            <button
              onClick={() => removeSceneTextLayer(selectedTextLayer.id)}
              title="Delete Text"
              className="p-1 rounded hover:bg-red-600/20 text-red-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>

      {/* Empty Hint */}
      {sceneLayers.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
          <div className="bg-slate-900/90 border border-slate-700 rounded-xl px-5 py-3 text-xs text-slate-300 shadow-lg">
            Click any cutout in the{' '}
            <strong className="text-blue-400">Bottom Cutout Tray</strong> to
            place it onto the scene artboard.
          </div>
        </div>
      )}

      {/* Artboard */}
      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          width: sceneW,
          height: sceneH,
        }}
        className="absolute top-0 left-0 border border-slate-700 shadow-2xl"
      >
        <canvas
          ref={canvasRef}
          style={{ width: sceneW, height: sceneH }}
          className="block"
        />

        {/* Snap-to-Center Guides */}
        {snapGuides.x && (
          <div
            style={{ left: sceneW / 2, width: Math.max(1, 1.5 / zoom) }}
            className="absolute inset-y-0 bg-cyan-400/80 pointer-events-none"
          />
        )}
        {snapGuides.y && (
          <div
            style={{ top: sceneH / 2, height: Math.max(1, 1.5 / zoom) }}
            className="absolute inset-x-0 bg-cyan-400/80 pointer-events-none"
          />
        )}

        {/* Transform Handles for Selected Layer */}
        {selectedLayer && selectedCutout && (
          <div
            style={{
              left: selectedLayer.x,
              top: selectedLayer.y,
              width: selectedCutout.bbox.width * selectedLayer.scaleX,
              height: selectedCutout.bbox.height * selectedLayer.scaleY,
              transform: `translate(-50%, -50%) rotate(${selectedLayer.rotation}rad)`,
              borderWidth: Math.max(1.5, 2 / zoom),
            }}
            className="absolute border-blue-400 pointer-events-none"
          >
            {/* Top Rotation Handle */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                const pt = screenToScene(e.clientX, e.clientY);
                interactionRef.current = {
                  type: 'rotate',
                  layerId: selectedLayer.id,
                  cx: selectedLayer.x,
                  cy: selectedLayer.y,
                  startAngle: Math.atan2(
                    pt.y - selectedLayer.y,
                    pt.x - selectedLayer.x
                  ),
                  origRot: selectedLayer.rotation,
                };
              }}
              style={{
                width: 14 / zoom,
                height: 14 / zoom,
                top: -24 / zoom,
                left: '50%',
                transform: 'translate(-50%, -50%)',
                borderWidth: 2 / zoom,
              }}
              className="absolute rounded-full bg-blue-500 border-white pointer-events-auto cursor-grab"
            />

            {/* Bottom-Right Scale Handle */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                const pt = screenToScene(e.clientX, e.clientY);
                interactionRef.current = {
                  type: 'scale',
                  layerId: selectedLayer.id,
                  cx: selectedLayer.x,
                  cy: selectedLayer.y,
                  startDist: Math.max(
                    10,
                    Math.hypot(pt.x - selectedLayer.x, pt.y - selectedLayer.y)
                  ),
                  origScaleX: selectedLayer.scaleX,
                  origScaleY: selectedLayer.scaleY,
                };
              }}
              style={{
                width: 14 / zoom,
                height: 14 / zoom,
                right: -7 / zoom,
                bottom: -7 / zoom,
                borderWidth: 2 / zoom,
              }}
              className="absolute bg-white border-blue-500 rounded-sm pointer-events-auto cursor-nwse-resize"
            />
          </div>
        )}
      </div>

      {/* Zoom Controls */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-3 right-3 flex items-center gap-1 bg-slate-900/90 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-300 shadow-lg"
      >
        <button
          onClick={() => setZoom((z) => Math.max(0.05, z / 1.25))}
          className="p-1 rounded hover:bg-slate-800 cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span className="font-mono text-[11px] w-11 text-center">
          {Math.round(zoom * 100)}%
        </span>
        <button
          onClick={() => setZoom((z) => Math.min(8, z * 1.25))}
          className="p-1 rounded hover:bg-slate-800 cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={fitToViewport}
          className="p-1 rounded hover:bg-slate-800 cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
