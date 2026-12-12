import React from 'react';
import {
  BookmarkPlus,
  BoxSelect,
  Contrast,
  Eraser,
  Hand,
  Layers2,
  MousePointerClick,
  Paintbrush,
  Pentagon,
  RotateCcw,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useEditorStore } from '../../store/useEditorStore';
import type { ActiveTool } from '../../types/editor';

export const LeftToolRail: React.FC = () => {
  const {
    mode,
    activeTool,
    brushSize,
    brushHardness,
    magicTolerance,
    granularity,
    rawMasks,
    finalAlpha,
    manualDelta,
    sourceBitmap,
    embeddingReady,
    setActiveTool,
    setBrushSize,
    setBrushHardness,
    setMagicTolerance,
    autoSelectSubject,
    invertMask,
    cycleGranularity,
    resetManualEdits,
    clearSelection,
    saveCurrentCutoutToTray,
  } = useEditorStore();

  if (mode === 'compose') {
    return null;
  }

  const tools: {
    id: ActiveTool;
    label: string;
    shortLabel: string;
    hint: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'smart_click',
      label: 'Smart Click',
      shortLabel: 'Click',
      hint: 'Left-click: Add (+), Right-click or Alt+Click: Exclude (-)',
      icon: <MousePointerClick className="w-4 h-4" />,
    },
    {
      id: 'box_select',
      label: 'Box Select',
      shortLabel: 'Box',
      hint: 'Drag a bounding box around the object',
      icon: <BoxSelect className="w-4 h-4" />,
    },
    {
      id: 'polygon_select',
      label: 'Polygon Select',
      shortLabel: 'Poly',
      hint: 'Click points around an object, then close or double-click to auto-select inside',
      icon: <Pentagon className="w-4 h-4" />,
    },
    {
      id: 'brush_restore',
      label: 'Restore Brush',
      shortLabel: 'Paint',
      hint: 'Paint in missing foreground areas',
      icon: <Paintbrush className="w-4 h-4" />,
    },
    {
      id: 'brush_erase',
      label: 'Erase Brush',
      shortLabel: 'Erase',
      hint: 'Paint out unwanted background areas',
      icon: <Eraser className="w-4 h-4" />,
    },
    {
      id: 'magic_erase',
      label: 'Magic Eraser',
      shortLabel: 'Magic',
      hint: 'Click a uniform background gap to erase connected matching colors',
      icon: <Wand2 className="w-4 h-4" />,
    },
    {
      id: 'hand',
      label: 'Pan / Hand',
      shortLabel: 'Pan',
      hint: 'Drag to pan canvas (or hold Spacebar)',
      icon: <Hand className="w-4 h-4" />,
    },
  ];

  const isBrush =
    activeTool === 'brush_restore' || activeTool === 'brush_erase';
  const isMagic = activeTool === 'magic_erase';

  const scopeLabels = ['Part', 'Object', 'Full'] as const;

  return (
    <aside className="w-full h-14 md:w-16 md:h-auto shrink-0 border-t md:border-t-0 md:border-r border-slate-800 bg-slate-900/95 flex flex-row md:flex-col items-center px-2 md:px-1.5 md:py-2.5 gap-1 md:gap-1.5 overflow-x-auto md:overflow-visible select-none z-10 relative">
      {/* 1-Click Auto Subject */}
      <button
        onClick={autoSelectSubject}
        disabled={!embeddingReady}
        title="Auto-Select Main Subject (1-Click)"
        className="min-w-[46px] h-11 md:w-full md:h-12 shrink-0 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/30 text-indigo-300 disabled:opacity-35 disabled:pointer-events-none flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer"
      >
        <Sparkles className="w-4 h-4" />
        <span className="text-[9px] font-semibold leading-none">Auto</span>
      </button>

      {tools.map((t) => (
        <button
          key={t.id}
          onClick={() => setActiveTool(t.id)}
          title={`${t.label} — ${t.hint}`}
          className={`min-w-[46px] h-11 md:w-full md:h-12 shrink-0 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
            activeTool === t.id
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
          }`}
        >
          {t.icon}
          <span className="text-[9px] font-medium leading-none">
            {t.shortLabel}
          </span>
        </button>
      ))}

      {/* Brush Settings Flyout when Brush is active */}
      {isBrush && (
        <div className="fixed bottom-36 left-3 right-3 sm:right-auto sm:w-56 md:absolute md:left-15 md:top-28 md:bottom-auto md:w-52 bg-slate-900/95 backdrop-blur-sm border border-slate-700 rounded-xl shadow-xl p-3 space-y-3 z-30">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-200">Brush Mode</span>
          </div>
          <div className="grid grid-cols-2 gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800 text-[11px]">
            <button
              onClick={() => setActiveTool('brush_restore')}
              className={`py-1 rounded font-medium cursor-pointer transition-colors ${
                activeTool === 'brush_restore'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              + Include
            </button>
            <button
              onClick={() => setActiveTool('brush_erase')}
              className={`py-1 rounded font-medium cursor-pointer transition-colors ${
                activeTool === 'brush_erase'
                  ? 'bg-red-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              − Exclude
            </button>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>Size</span>
              <span className="font-mono text-slate-200">{brushSize}px</span>
            </div>
            <input
              type="range"
              min={5}
              max={200}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              className="w-full accent-blue-500 cursor-pointer"
            />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>Hardness</span>
              <span className="font-mono text-slate-200">{brushHardness}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={brushHardness}
              onChange={(e) => setBrushHardness(Number(e.target.value))}
              className="w-full accent-blue-500 cursor-pointer"
            />
          </div>
        </div>
      )}

      {/* Magic Eraser Tolerance Flyout */}
      {isMagic && (
        <div className="fixed bottom-36 left-3 right-3 sm:right-auto sm:w-56 md:absolute md:left-15 md:top-52 md:bottom-auto md:w-52 bg-slate-900/95 backdrop-blur-sm border border-slate-700 rounded-xl shadow-xl p-3 space-y-2 z-30">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-200">Magic Eraser</span>
            <span className="font-mono text-slate-300">{magicTolerance}</span>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>Color Tolerance</span>
            </div>
            <input
              type="range"
              min={5}
              max={80}
              value={magicTolerance}
              onChange={(e) => setMagicTolerance(Number(e.target.value))}
              className="w-full accent-blue-500 cursor-pointer"
            />
          </div>
        </div>
      )}

      <div className="w-px h-7 md:w-8 md:h-px bg-slate-800 mx-0.5 md:my-0.5 shrink-0" />

      {/* Invert Mask */}
      <button
        onClick={invertMask}
        disabled={!finalAlpha}
        title="Invert Selection (Swap Foreground & Background)"
        className="min-w-[46px] h-11 md:w-full md:h-12 shrink-0 rounded-lg flex flex-col items-center justify-center gap-0.5 text-slate-300 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
      >
        <Contrast className="w-4 h-4" />
        <span className="text-[9px] font-medium leading-none">Invert</span>
      </button>

      {/* Selection Scope (Part / Object / Full) */}
      <button
        onClick={cycleGranularity}
        disabled={!rawMasks}
        title="Cycle Selection Scope (Part → Object → Full)"
        className="min-w-[46px] h-11 md:w-full md:h-12 shrink-0 rounded-lg flex flex-col items-center justify-center gap-0.5 text-slate-300 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
      >
        <Layers2 className="w-4 h-4 text-blue-400" />
        <span className="text-[9px] font-medium leading-none text-blue-300">
          {scopeLabels[granularity]}
        </span>
      </button>

      {/* Reset Brush Edits */}
      <button
        onClick={resetManualEdits}
        disabled={!manualDelta}
        title="Reset Manual Brush Edits"
        className="min-w-[46px] h-11 md:w-full md:h-12 shrink-0 rounded-lg flex flex-col items-center justify-center gap-0.5 text-slate-400 hover:text-amber-300 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
      >
        <RotateCcw className="w-4 h-4" />
        <span className="text-[9px] font-medium leading-none">Reset</span>
      </button>

      {/* Clear Selection */}
      <button
        onClick={clearSelection}
        disabled={!finalAlpha}
        title="Clear Current Selection"
        className="min-w-[46px] h-11 md:w-full md:h-12 shrink-0 rounded-lg flex flex-col items-center justify-center gap-0.5 text-slate-400 hover:text-red-400 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
      >
        <Trash2 className="w-4 h-4" />
        <span className="text-[9px] font-medium leading-none">Clear</span>
      </button>

      <div className="flex-1" />

      {/* Save Cutout to Tray */}
      <button
        onClick={() => void saveCurrentCutoutToTray()}
        disabled={!sourceBitmap || !finalAlpha}
        title="Save Cutout to Tray (for multi-object extraction & scene composition)"
        className="min-w-[48px] h-11 md:w-full md:h-12 shrink-0 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-35 disabled:pointer-events-none text-white flex flex-col items-center justify-center gap-0.5 shadow-md transition-colors cursor-pointer"
      >
        <BookmarkPlus className="w-4 h-4" />
        <span className="text-[9px] font-semibold leading-none">Save</span>
      </button>
    </aside>
  );
};
