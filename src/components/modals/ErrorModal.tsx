import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cpu,
  FolderOpen,
  Paintbrush,
  RefreshCw,
  X,
} from 'lucide-react';
import { useEditorStore } from '../../store/useEditorStore';

export const ErrorModal: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showDetails, setShowDetails] = useState(false);

  const {
    appError,
    activeModelConfig,
    sourceBitmap,
    clearError,
    retryModelLoad,
    retryEncodeImage,
    setModelTier,
    switchToWasmFallback,
    enableManualBrushMode,
    loadImageFile,
  } = useEditorStore();

  if (!appError) return null;

  const isHD = activeModelConfig?.tier === 'hd';
  const isWebGPU = activeModelConfig?.device === 'webgpu';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 select-none">
      <div className="w-full max-w-md bg-slate-900 border border-slate-700/90 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                {appError.title}
              </h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                {appError.message}
              </p>
            </div>
          </div>
          <button
            onClick={clearError}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer shrink-0"
            title="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Actionable Recovery Options */}
        <div className="p-5 space-y-2.5 text-xs">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.heic,.heif"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void loadImageFile(f);
              e.target.value = '';
            }}
          />

          {appError.category === 'image_decode' && (
            <button
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Choose Another Image</span>
            </button>
          )}

          {appError.category === 'model_load' && (
            <>
              <button
                onClick={retryModelLoad}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry Loading AI Model</span>
              </button>
              {isHD && (
                <button
                  onClick={() => setModelTier('lite')}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Cpu className="w-4 h-4 text-blue-400" />
                  <span>Switch to Lite Model (~15MB)</span>
                </button>
              )}
              {isWebGPU && (
                <button
                  onClick={switchToWasmFallback}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Cpu className="w-4 h-4 text-amber-400" />
                  <span>Use Compatibility Mode (CPU / WASM)</span>
                </button>
              )}
            </>
          )}

          {(appError.category === 'image_encode' ||
            appError.category === 'mask_decode' ||
            appError.category === 'unknown') && (
            <>
              {sourceBitmap && (
                <button
                  onClick={retryEncodeImage}
                  className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Retry AI Analysis</span>
                </button>
              )}
              {isHD && (
                <button
                  onClick={() => setModelTier('lite')}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Cpu className="w-4 h-4 text-blue-400" />
                  <span>Switch to Lite Model (~15MB)</span>
                </button>
              )}
              {isWebGPU && (
                <button
                  onClick={switchToWasmFallback}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Cpu className="w-4 h-4 text-amber-400" />
                  <span>Use Compatibility Mode (CPU / WASM)</span>
                </button>
              )}
            </>
          )}

          {/* Always offer manual brush editing if an image is loaded */}
          {sourceBitmap && appError.category !== 'image_decode' && (
            <button
              onClick={enableManualBrushMode}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Paintbrush className="w-4 h-4" />
              <span>Continue Editing Manually with Brush</span>
            </button>
          )}

          <button
            onClick={clearError}
            className="w-full py-2 px-4 rounded-xl text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 font-medium cursor-pointer transition-colors"
          >
            Dismiss
          </button>

          {/* Collapsible technical details */}
          {appError.technicalDetails && (
            <div className="pt-2 border-t border-slate-800">
              <button
                onClick={() => setShowDetails((s) => !s)}
                className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-300 cursor-pointer"
              >
                {showDetails ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
                <span>Technical details</span>
              </button>
              {showDetails && (
                <pre className="mt-2 p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[10px] font-mono text-slate-400 whitespace-pre-wrap break-all max-h-28 overflow-y-auto">
                  {appError.technicalDetails}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
