import React, { useState } from 'react';
import JSZip from 'jszip';
import { Archive, Download, Plus, Trash2 } from 'lucide-react';
import { renderStyledCutout } from '../../engine/compositor';
import { DEFAULT_STYLE, useEditorStore } from '../../store/useEditorStore';
import type { CutoutItem } from '../../types/editor';

async function cutoutToPngBlob(item: CutoutItem): Promise<Blob> {
  const canvas = renderStyledCutout(
    item.croppedBitmap,
    item.alphaMask,
    item.bbox.width,
    item.bbox.height,
    {
      ...item.style,
      background: { ...DEFAULT_STYLE.background, type: 'transparent' },
    }
  );
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))),
      'image/png'
    );
  });
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const BottomCutoutTray: React.FC = () => {
  const {
    cutouts,
    mode,
    loadCutoutForEdit,
    removeCutout,
    addCutoutToScene,
  } = useEditorStore();
  const [zipping, setZipping] = useState(false);

  if (cutouts.length === 0) {
    return (
      <footer className="h-10 sm:h-12 shrink-0 border-t border-slate-800 bg-slate-900/95 px-3 sm:px-4 flex items-center justify-between text-[11px] sm:text-xs text-slate-500 select-none truncate">
        <span className="truncate">
          Cutout Tray — Tap{' '}
          <strong className="text-emerald-400">Save Cutout</strong> to collect
          items.
        </span>
      </footer>
    );
  }

  const handleDownloadSingle = async (
    e: React.MouseEvent,
    item: CutoutItem,
    index: number
  ) => {
    e.stopPropagation();
    const blob = await cutoutToPngBlob(item);
    const num = String(index + 1).padStart(2, '0');
    triggerDownload(blob, `cutout_${num}.png`);
  };

  const handleDownloadAllZip = async () => {
    if (cutouts.length === 0 || zipping) return;
    setZipping(true);
    try {
      const zip = new JSZip();
      for (let i = 0; i < cutouts.length; i++) {
        const blob = await cutoutToPngBlob(cutouts[i]);
        const num = String(i + 1).padStart(2, '0');
        zip.file(`cutout_${num}.png`, blob);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      triggerDownload(zipBlob, 'localcut_assets.zip');
    } finally {
      setZipping(false);
    }
  };

  return (
    <footer className="h-22 sm:h-28 shrink-0 border-t border-slate-800 bg-slate-900/95 px-2.5 sm:px-3 py-1.5 sm:py-2 flex items-center gap-2 sm:gap-3 select-none z-10">
      <div className="flex-1 flex items-center gap-2 sm:gap-2.5 overflow-x-auto py-1">
        {cutouts.map((item, idx) => (
          <div
            key={item.id}
            onClick={() =>
              mode === 'compose'
                ? addCutoutToScene(item.id)
                : loadCutoutForEdit(item.id)
            }
            title={
              mode === 'compose'
                ? `Tap to add "${item.name}" to Scene`
                : `Tap to re-edit "${item.name}" (${item.bbox.width}×${item.bbox.height}px)`
            }
            className="group relative h-16 w-20 sm:h-20 sm:w-24 shrink-0 rounded-lg border border-slate-700 hover:border-blue-500 checkerboard-bg overflow-hidden cursor-pointer transition-all"
          >
            <img
              src={item.thumbnailUrl}
              alt={item.name}
              className="w-full h-full object-contain p-1"
            />

            <div className="absolute bottom-0 inset-x-0 bg-slate-950/80 px-1.5 py-0.5 text-[9px] sm:text-[10px] text-slate-300 flex items-center justify-between">
              <span className="truncate">{item.name}</span>
              <span className="text-slate-500 font-mono hidden sm:inline">
                {item.bbox.width}×{item.bbox.height}
              </span>
            </div>

            {/* Always visible on touch, hover-reveal on desktop */}
            <div className="absolute top-1 right-1 flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
              {mode === 'compose' && (
                <span className="p-1 rounded bg-blue-600 text-white shadow">
                  <Plus className="w-3 h-3" />
                </span>
              )}
              <button
                onClick={(e) => void handleDownloadSingle(e, item, idx)}
                title="Download PNG (1:1 Native Res)"
                className="p-1 rounded bg-slate-900/90 hover:bg-blue-600 text-slate-200 cursor-pointer"
              >
                <Download className="w-3 h-3" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  removeCutout(item.id);
                }}
                title="Delete cutout"
                className="p-1 rounded bg-slate-900/90 hover:bg-red-600 text-slate-200 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="shrink-0 flex flex-col items-end gap-1 pl-2 border-l border-slate-800">
        <button
          onClick={() => void handleDownloadAllZip()}
          disabled={zipping}
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 cursor-pointer disabled:opacity-50"
        >
          <Archive className="w-3.5 h-3.5 text-blue-400" />
          <span className="hidden sm:inline">
            {zipping ? 'Packing .ZIP...' : 'Download All (.ZIP)'}
          </span>
          <span className="sm:hidden">{zipping ? '...' : '.ZIP'}</span>
        </button>
        <span className="text-[10px] text-slate-500 hidden sm:inline">
          {cutouts.length} item{cutouts.length === 1 ? '' : 's'} at native res
        </span>
      </div>
    </footer>
  );
};
