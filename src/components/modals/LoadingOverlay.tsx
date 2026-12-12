import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Loader2,
  Scissors,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEditorStore } from '../../store/useEditorStore';

function formatBytesMB(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const LoadingOverlay: React.FC = () => {
  const {
    workerStatus,
    modelProgress,
    activeModelConfig,
    isDecodingFile,
    sourceBitmap,
  } = useEditorStore();

  const [dismissedModelModal, setDismissedModelModal] = useState(false);

  // Reset dismissal if user switches model tier and starts loading again
  useEffect(() => {
    if (workerStatus === 'model_ready' || workerStatus === 'ready') {
      setDismissedModelModal(false);
    }
  }, [workerStatus]);

  const isLoadingModel = workerStatus === 'loading_model';
  const isProcessingImage = isDecodingFile || workerStatus === 'encoding';

  // Priority 1: Upfront Model Download / Initialization Screen
  if (isLoadingModel && !dismissedModelModal) {
    const pct =
      modelProgress?.progress !== undefined
        ? Math.min(100, Math.max(0, Math.round(modelProgress.progress)))
        : null;
    const loadedMB = formatBytesMB(modelProgress?.loaded);
    const totalMB = formatBytesMB(modelProgress?.total);
    const trackedFiles = (modelProgress?.files ?? []).filter(
      (f) => f.file.endsWith('.onnx') || !f.done
    );

    return (
      <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 select-none">
        <div className="w-full max-w-md bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl p-6 space-y-5 relative">
          <button
            onClick={() => setDismissedModelModal(true)}
            title="Minimize to top bar"
            className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
              <Scissors className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Preparing Picturey AI Engine
              </h2>
              <div className="flex items-center gap-2 mt-1">
                {activeModelConfig && (
                  <>
                    <span className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Cpu className="w-3 h-3" />
                      {activeModelConfig.label}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-mono uppercase ${
                        activeModelConfig.device === 'webgpu'
                          ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                          : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                      }`}
                    >
                      {activeModelConfig.device}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Aggregate Monotonic Progress Bar */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">
                {pct !== null
                  ? 'Downloading & caching AI weights...'
                  : modelProgress?.status || 'Initializing runtime...'}
              </span>
              <span className="font-mono text-blue-400 font-semibold">
                {pct !== null ? `${pct}%` : '...'}
              </span>
            </div>

            <div className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
              {pct !== null ? (
                <div
                  className="h-full w-full bg-gradient-to-r from-blue-600 to-indigo-500 origin-left transition-transform duration-150 ease-out will-change-transform rounded-full"
                  style={{ transform: `scaleX(${pct / 100})` }}
                />
              ) : (
                <div className="h-full w-full bg-gradient-to-r from-blue-500 to-indigo-400 rounded-full animate-indeterminate" />
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>
                {loadedMB && totalMB
                  ? `${loadedMB} / ${totalMB}`
                  : 'First-time setup — cached for offline use'}
              </span>
              {sourceBitmap && (
                <span className="text-indigo-400">Image queued</span>
              )}
            </div>

            {/* Per-file breakdown */}
            {trackedFiles.length > 0 && (
              <div className="pt-2 space-y-1.5 max-h-28 overflow-y-auto">
                {trackedFiles.map((f) => (
                  <div
                    key={f.file}
                    className="flex items-center justify-between gap-2 text-[11px] bg-slate-950/60 border border-slate-800/80 rounded-lg px-2.5 py-1"
                  >
                    <span className="truncate text-slate-300">{f.file}</span>
                    <span className="shrink-0 flex items-center gap-1 font-mono text-slate-400">
                      {f.done ? (
                        <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                      ) : (
                        `${f.progress}%`
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              100% on-device • Zero server uploads
            </span>
            <button
              onClick={() => setDismissedModelModal(true)}
              className="text-blue-400 hover:text-blue-300 font-medium cursor-pointer"
            >
              Run in background
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Priority 2: Image Decoding / SAM Embedding Computation HUD
  if (isProcessingImage) {
    return (
      <div className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-xs flex items-center justify-center p-4 pointer-events-auto select-none">
        <div className="w-full max-w-xs bg-slate-900/95 border border-slate-700 rounded-2xl shadow-2xl p-5 flex flex-col items-center text-center gap-3">
          <div className="w-10 h-10 rounded-full bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
            <Loader2 className="w-5 h-5 animate-spin will-change-transform" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              {isDecodingFile
                ? 'Decoding HEIC image...'
                : 'Analyzing image boundaries...'}
            </h3>
            <p className="text-[11px] text-slate-400 mt-1">
              {isDecodingFile
                ? 'Converting to full-resolution bitmap locally'
                : 'Computing local AI embeddings on your device'}
            </p>
          </div>
          <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
            <div className="h-full w-full bg-gradient-to-r from-indigo-500 to-blue-500 rounded-full animate-indeterminate" />
          </div>
        </div>
      </div>
    );
  }

  return null;
};
