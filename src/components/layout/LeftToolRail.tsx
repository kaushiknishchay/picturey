import React from 'react';
import {
  BookmarkPlus,
  BoxSelect,
  Eraser,
  Hand,
  Layers2,
  MousePointerClick,
  Paintbrush,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useEditorStore } from '../../store/useEditorStore';
import type { ActiveTool } from '../../types/editor';

export const LeftToolRail: React.FC = () => {
  const {
    mode,
    activeTool,
    brushSize,
    brushHardness,
    granularity,
    rawMasks,
    finalAlpha,
    manualDelta,
    sourceBitmap,
    setActiveTool,
    setBrushSize,
    setBrushHardness,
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
    hint: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'smart_click',
      label: 'Smart Click',
      hint: 'Left-click: Add (+), Right-click or Alt+Click: Exclude (-)',
      icon: <MousePointerClick className="w-4 h-4" />,
    },
    {
      id: 'box_select',
      label: 'Box Select',
      hint: 'Drag a bounding box around the object',
      icon: <BoxSelect className="w-4 h-4" />,
    },
    {
      id: 'brush_restore',
      label: 'Restore Brush',
      hint: 'Paint in missing foreground areas',
      icon: <Paintbrush className="w-4 h-4" />,
    },
    {
      id: 'brush_erase',
      label: 'Erase Brush',
      hint: 'Paint out unwanted background areas',
      icon: <Eraser className="w-4 h-4" />,
    },
    {
      id: 'hand',
      label: 'Pan / Hand',
      hint: 'Drag to pan canvas (or hold Spacebar)',
      icon: <Hand className="w-4 h-4" />,
    },
  ];

  const isBrush =
    activeTool === 'brush_restore' || activeTool === 'brush_erase';

  return (
    <aside className="w-full h-13 md:w-14 md:h-auto shrink-0 border-t md:border-t-0 md:border-r border-slate-800 bg-slate-900/95 flex flex-row md:flex-col items-center px-2 md:px-0 md:py-3 gap-1.5 md:gap-2 overflow-x-auto md:overflow-visible select-none z-10 relative">
      {tools.map((t) => (
        <button
          key={t.id}
          onClick={() => setActiveTool(t.id)}
          title={`${t.label} — ${t.hint}`}
          className={`w-10 h-10 shrink-0 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
            activeTool === t.id
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
          }`}
        >
          {t.icon}
        </button>
      ))}

      {/* Brush Settings Flyout when Brush is active */}
      {isBrush && (
        <div className="fixed bottom-36 left-3 right-3 sm:right-auto sm:w-56 md:absolute md:left-15 md:top-28 md:bottom-auto md:w-52 bg-slate-900/95 backdrop-blur-sm border border-slate-700 rounded-xl shadow-xl p-3 space-y-3 z-30">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-200">
              {activeTool === 'brush_restore' ? 'Restore Brush' : 'Erase Brush'}
            </span>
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

      <div className="w-px h-7 md:w-7 md:h-px bg-slate-800 mx-0.5 md:my-1 shrink-0" />

      {/* Granularity Cycle (1 / 2 / 3) */}
      <button
        onClick={cycleGranularity}
        disabled={!rawMasks}
        title="Cycle Mask Granularity (1: Sub-part / 2: Whole / 3: Group)"
        className="w-10 h-10 shrink-0 rounded-lg flex flex-col items-center justify-center text-slate-300 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
      >
        <Layers2 className="w-3.5 h-3.5 text-blue-400" />
        <span className="text-[10px] font-mono leading-none mt-0.5">
          {granularity + 1}/3
        </span>
      </button>

      {/* Reset Brush Edits */}
      <button
        onClick={resetManualEdits}
        disabled={!manualDelta}
        title="Reset Manual Brush Edits"
        className="w-10 h-10 shrink-0 rounded-lg flex items-center justify-center text-slate-400 hover:text-amber-300 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
      >
        <RotateCcw className="w-4 h-4" />
      </button>

      {/* Clear Selection */}
      <button
        onClick={clearSelection}
        disabled={!finalAlpha}
        title="Clear Current Selection"
        className="w-10 h-10 shrink-0 rounded-lg flex items-center justify-center text-slate-400 hover:text-red-400 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
      >
        <Trash2 className="w-4 h-4" />
      </button>

      <div className="flex-1" />

      {/* Save Cutout to Tray */}
      <button
        onClick={() => void saveCurrentCutoutToTray()}
        disabled={!sourceBitmap || !finalAlpha}
        title="Save Cutout to Tray (for multi-object extraction & scene composition)"
        className="w-10 h-10 shrink-0 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-35 disabled:pointer-events-none text-white flex items-center justify-center shadow-md transition-colors cursor-pointer"
      >
        <BookmarkPlus className="w-4 h-4" />
      </button>
    </aside>
  );
};
