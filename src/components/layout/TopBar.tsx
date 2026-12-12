import React, { useRef } from 'react';
import {
  Cpu,
  Download,
  FolderOpen,
  Images,
  Layers,
  PanelRight,
  Redo2,
  Scissors,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react';
import { useEditorStore } from '../../store/useEditorStore';
import type { ModelTier } from '../../types/editor';

export const TopBar: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const {
    requestedTier,
    activeModelConfig,
    workerStatus,
    modelProgress,
    sourceBitmap,
    imageWidth,
    imageHeight,
    isDecodingFile,
    mode,
    canUndo,
    canRedo,
    inspectorOpen,
    cutouts,
    setModelTier,
    loadImageFile,
    setMode,
    undo,
    redo,
    setInspectorOpen,
    setExportModalOpen,
    setBatchModalOpen,
  } = useEditorStore();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void loadImageFile(file);
      e.target.value = '';
    }
  };

  const progressPct =
    modelProgress?.progress !== undefined
      ? Math.round(modelProgress.progress)
      : null;

  return (
    <header className="h-12 sm:h-13 shrink-0 border-b border-slate-800 bg-slate-900/95 px-2 sm:px-3 flex items-center justify-between gap-1.5 sm:gap-2 select-none z-20 overflow-x-auto">
      {/* Left: Brand + Open File */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
            <Scissors className="w-4 h-4" />
          </div>
          <span className="font-semibold text-sm tracking-tight text-slate-100 hidden md:inline">
            Picturey
          </span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.heic,.heif"
          className="hidden"
          onChange={handleFileChange}
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
          title="Open local image"
        >
          <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
          <span className="hidden sm:inline">Open Image</span>
        </button>

        <button
          onClick={() => setBatchModalOpen(true)}
          className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
          title="Batch process multiple images"
        >
          <Images className="w-3.5 h-3.5 text-emerald-400" />
          <span className="hidden md:inline">Batch</span>
        </button>

        {sourceBitmap && (
          <span className="text-[11px] text-slate-400 font-mono hidden lg:inline">
            {imageWidth} × {imageHeight}px
          </span>
        )}
      </div>

      {/* Center: Mode Switcher + Model Selector */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
        <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800">
          <button
            onClick={() => setMode('extract')}
            className={`flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === 'extract'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
            <span className="sm:hidden">Cut</span>
            <span className="hidden sm:inline">Extract Assets</span>
          </button>
          <button
            onClick={() => setMode('compose')}
            className={`flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === 'compose'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="sm:hidden">Scene</span>
            <span className="hidden sm:inline">Compose Scene</span>
            {cutouts.length > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-slate-800 text-[10px] text-blue-300">
                {cutouts.length}
              </span>
            )}
          </button>
        </div>

        {/* Adaptive Model Selector */}
        <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg px-1.5 sm:px-2 py-1">
          <Cpu className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
          <select
            value={requestedTier}
            onChange={(e) => setModelTier(e.target.value as ModelTier)}
            className="bg-transparent text-[11px] sm:text-xs text-slate-200 focus:outline-none cursor-pointer max-w-[78px] sm:max-w-none"
            title="Select AI Segmentation Model"
          >
            <option value="auto" className="bg-slate-900">
              Auto ({activeModelConfig?.tier === 'hd' ? 'HD' : 'Lite'})
            </option>
            <option value="lite" className="bg-slate-900">
              Lite (~15MB)
            </option>
            <option value="hd" className="bg-slate-900">
              HD (~145MB)
            </option>
          </select>

          {activeModelConfig && (
            <span
              className={`hidden md:inline text-[10px] px-1.5 py-0.5 rounded font-mono uppercase ${
                activeModelConfig.device === 'webgpu'
                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
              }`}
            >
              {activeModelConfig.device}
            </span>
          )}
        </div>

        {/* Worker Status / Download Progress */}
        {isDecodingFile && (
          <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2 py-1 rounded-md">
            <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span>Decoding HEIC...</span>
          </div>
        )}
        {workerStatus === 'loading_model' && (
          <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-blue-300 bg-blue-500/10 border border-blue-500/20 px-2 py-1 rounded-md">
            <div className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
            <span className="hidden sm:inline">
              Loading AI{progressPct !== null ? ` ${progressPct}%` : '...'}
            </span>
            <span className="sm:hidden">
              {progressPct !== null ? `${progressPct}%` : 'AI...'}
            </span>
          </div>
        )}
        {workerStatus === 'encoding' && (
          <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-indigo-300 bg-indigo-500/10 border border-indigo-500/20 px-2 py-1 rounded-md">
            <div className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
            <span className="hidden sm:inline">Encoding image...</span>
          </div>
        )}
      </div>

      {/* Right: Undo/Redo, Inspector, Export */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <button
          onClick={undo}
          disabled={!canUndo}
          className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={redo}
          disabled={!canRedo}
          className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
          title="Redo (Ctrl+Y)"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <div className="w-px h-5 bg-slate-800 mx-0.5 sm:mx-1" />

        <button
          onClick={() => setInspectorOpen(!inspectorOpen)}
          className={`flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
            inspectorOpen
              ? 'bg-slate-800 text-blue-400 border-blue-500/40'
              : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
          }`}
          title="Toggle Style & Edge Inspector"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Style</span>
          <PanelRight className="w-3.5 h-3.5 hidden sm:inline" />
        </button>

        <button
          onClick={() => setExportModalOpen(true)}
          disabled={!sourceBitmap && cutouts.length === 0}
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:pointer-events-none text-white shadow-sm transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Export</span>
        </button>
      </div>
    </header>
  );
};
