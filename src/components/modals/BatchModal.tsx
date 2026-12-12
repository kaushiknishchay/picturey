import React, { useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Archive,
  CheckCircle2,
  FolderPlus,
  Loader2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  computeStyledBoundingBox,
  renderStyledCutout,
} from '../../engine/compositor';
import { DEFAULT_STYLE, useEditorStore } from '../../store/useEditorStore';
import { isSupportedImageFile } from '../../utils/imageLoader';

interface BatchEntry {
  id: string;
  file: File;
  status: 'queued' | 'processing' | 'done' | 'error';
  dimensions?: string;
}

function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 60000
): Promise<boolean> {
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      if (predicate()) {
        resolve(true);
        return;
      }
      if (Date.now() - start > timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(check, 80);
    };
    check();
  });
}

export const BatchModal: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { batchModalOpen, setBatchModalOpen, workerStatus } = useEditorStore();

  const [entries, setEntries] = useState<BatchEntry[]>([]);
  const [running, setRunning] = useState(false);
  const [trimToSubject, setTrimToSubject] = useState(true);

  if (!batchModalOpen) return null;

  const addFiles = (fileList: FileList | null) => {
    if (!fileList) return;
    const valid = Array.from(fileList).filter(isSupportedImageFile);
    if (valid.length === 0) return;
    setEntries((prev) => [
      ...prev,
      ...valid.map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        status: 'queued' as const,
      })),
    ]);
  };

  const handleRunBatch = async () => {
    if (entries.length === 0 || running || workerStatus === 'loading_model') {
      return;
    }
    setRunning(true);
    const zip = new JSZip();
    let successCount = 0;

    try {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        setEntries((prev) =>
          prev.map((e, idx) =>
            idx === i ? { ...e, status: 'processing' } : e
          )
        );

        try {
          await useEditorStore.getState().loadImageFile(entry.file);

          const embedded = await waitForCondition(() => {
            const s = useEditorStore.getState();
            return s.embeddingReady || Boolean(s.appError);
          });

          if (!embedded || useEditorStore.getState().appError) {
            throw new Error('Encoding failed');
          }

          useEditorStore.getState().autoSelectSubject();

          const decoded = await waitForCondition(() => {
            const s = useEditorStore.getState();
            return (
              (s.finalAlpha !== null && s.workerStatus === 'ready') ||
              Boolean(s.appError)
            );
          });

          const state = useEditorStore.getState();
          const exportData = state.getNativeExportData();
          if (!decoded || !state.sourceBitmap || !exportData) {
            throw new Error('Selection failed');
          }

          const exportStyle = {
            ...exportData.style,
            background: { ...DEFAULT_STYLE.background, type: 'transparent' as const },
          };

          const cropBox = trimToSubject
            ? computeStyledBoundingBox(
                exportData.alpha,
                state.imageWidth,
                state.imageHeight,
                exportStyle,
                16
              )
            : null;

          const canvas = renderStyledCutout(
            state.sourceBitmap,
            exportData.alpha,
            state.imageWidth,
            state.imageHeight,
            exportStyle,
            cropBox
          );

          const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))),
              'image/png'
            );
          });

          const baseName = entry.file.name.replace(/\.[^.]+$/, '');
          zip.file(`${baseName}_cutout.png`, blob);
          successCount++;

          setEntries((prev) =>
            prev.map((e, idx) =>
              idx === i
                ? {
                    ...e,
                    status: 'done',
                    dimensions: `${canvas.width}×${canvas.height}`,
                  }
                : e
            )
          );
        } catch {
          useEditorStore.getState().clearError();
          setEntries((prev) =>
            prev.map((e, idx) => (idx === i ? { ...e, status: 'error' } : e))
          );
        }
      }

      if (successCount > 0) {
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const url = URL.createObjectURL(zipBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'picturey_batch.zip';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 select-none">
      <div className="w-full max-w-lg max-h-[90dvh] flex flex-col bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden text-xs">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Batch Auto-Cutout Queue
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Drop multiple images to auto-cut at 1:1 native resolution locally
            </p>
          </div>
          <button
            onClick={() => !running && setBatchModalOpen(false)}
            disabled={running}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 flex-1 overflow-y-auto">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.heic,.heif"
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div
            onClick={() => !running && fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!running) addFiles(e.dataTransfer.files);
            }}
            className="border-2 border-dashed border-slate-700 hover:border-blue-500 rounded-xl p-5 text-center cursor-pointer transition-colors bg-slate-950/50"
          >
            <FolderPlus className="w-6 h-6 mx-auto mb-2 text-blue-400" />
            <p className="text-slate-200 font-medium">
              Click or drag multiple images here
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              PNG, JPG, WebP, HEIC/HEIF
            </p>
          </div>

          <label className="flex items-center justify-between text-slate-300 cursor-pointer bg-slate-950/60 px-3 py-2 rounded-lg border border-slate-800">
            <span>Auto-crop to subject (+16px padding)</span>
            <input
              type="checkbox"
              checked={trimToSubject}
              onChange={(e) => setTrimToSubject(e.target.checked)}
              disabled={running}
              className="accent-blue-500"
            />
          </label>

          {entries.length > 0 && (
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {entry.status === 'processing' && (
                      <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0" />
                    )}
                    {entry.status === 'done' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                    {entry.status === 'error' && (
                      <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    )}
                    {entry.status === 'queued' && (
                      <div className="w-2 h-2 rounded-full bg-slate-600 mx-0.5 shrink-0" />
                    )}
                    <span className="truncate text-slate-200">
                      {entry.file.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {entry.dimensions && (
                      <span className="font-mono text-[10px] text-slate-400">
                        {entry.dimensions}
                      </span>
                    )}
                    {!running && (
                      <button
                        onClick={() =>
                          setEntries((prev) =>
                            prev.filter((x) => x.id !== entry.id)
                          )
                        }
                        className="p-1 text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between gap-2">
          <button
            onClick={() => setEntries([])}
            disabled={running || entries.length === 0}
            className="px-3 py-2 rounded-lg text-slate-400 hover:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            Clear List
          </button>
          <button
            onClick={() => void handleRunBatch()}
            disabled={
              running ||
              entries.length === 0 ||
              workerStatus === 'loading_model'
            }
            className="py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:pointer-events-none text-white font-semibold flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Archive className="w-4 h-4" />
            <span>
              {running
                ? 'Processing Batch...'
                : `Process & Download (${entries.length})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
