import React, { useMemo, useState } from 'react';
import JSZip from 'jszip';
import { Archive, Check, Copy, Download, X } from 'lucide-react';
import {
  computeStyledBoundingBox,
  renderSceneComposition,
  renderStyledCutout,
} from '../../engine/compositor';
import { DEFAULT_STYLE, useEditorStore } from '../../store/useEditorStore';
import type { ExportBounds, ExportFormat } from '../../types/editor';
import { getSceneDimensions } from '../canvas/SceneComposerCanvas';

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

export const ExportModal: React.FC = () => {
  const {
    exportModalOpen,
    setExportModalOpen,
    mode,
    fileName,
    sourceBitmap,
    imageWidth,
    imageHeight,
    workWidth,
    finalAlpha,
    style,
    cutouts,
    sceneAspect,
    sceneLayers,
    sceneTextLayers,
    getNativeExportData,
  } = useEditorStore();

  const [format, setFormat] = useState<ExportFormat>('png');
  const [quality, setQuality] = useState(92);
  const [losslessWebP, setLosslessWebP] = useState(true);
  const [bounds, setBounds] = useState<ExportBounds>('trim');
  const [trimPadding, setTrimPadding] = useState(16);
  const [jpgMatteColor, setJpgMatteColor] = useState('#ffffff');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const nativeExport = useMemo(() => {
    if (!exportModalOpen || mode !== 'extract') return null;
    return getNativeExportData();
  }, [exportModalOpen, mode, getNativeExportData, finalAlpha, style, workWidth]);

  const cropBox = useMemo(() => {
    if (mode === 'compose' || bounds === 'original' || !nativeExport) {
      return null;
    }
    return computeStyledBoundingBox(
      nativeExport.alpha,
      imageWidth,
      imageHeight,
      nativeExport.style,
      trimPadding
    );
  }, [mode, bounds, nativeExport, imageWidth, imageHeight, trimPadding]);

  const outputDimensions = useMemo(() => {
    if (mode === 'compose') {
      return getSceneDimensions(sceneAspect, imageWidth, imageHeight);
    }
    if (cropBox) {
      return { width: cropBox.width, height: cropBox.height };
    }
    return { width: imageWidth, height: imageHeight };
  }, [mode, sceneAspect, imageWidth, imageHeight, cropBox]);

  if (!exportModalOpen) return null;

  const renderTargetCanvas = (): HTMLCanvasElement | null => {
    let canvas: HTMLCanvasElement;
    if (mode === 'compose') {
      const dims = getSceneDimensions(sceneAspect, imageWidth, imageHeight);
      canvas = renderSceneComposition(
        dims.width,
        dims.height,
        style.background,
        sourceBitmap,
        sceneLayers,
        cutouts,
        sceneTextLayers
      );
    } else {
      if (!sourceBitmap || !nativeExport) return null;
      canvas = renderStyledCutout(
        sourceBitmap,
        nativeExport.alpha,
        imageWidth,
        imageHeight,
        nativeExport.style,
        cropBox
      );
    }

    // For JPG with transparent background, composite onto jpgMatteColor
    if (format === 'jpg' && style.background.type === 'transparent') {
      const flat = document.createElement('canvas');
      flat.width = canvas.width;
      flat.height = canvas.height;
      const ctx = flat.getContext('2d');
      if (ctx) {
        ctx.fillStyle = jpgMatteColor;
        ctx.fillRect(0, 0, flat.width, flat.height);
        ctx.drawImage(canvas, 0, 0);
      }
      return flat;
    }

    return canvas;
  };

  const canvasToBlob = async (
    canvas: HTMLCanvasElement,
    fmt: ExportFormat
  ): Promise<Blob> => {
    const mime =
      fmt === 'png'
        ? 'image/png'
        : fmt === 'webp'
          ? 'image/webp'
          : 'image/jpeg';
    const q =
      fmt === 'png'
        ? undefined
        : fmt === 'webp' && losslessWebP
          ? 1
          : quality / 100;

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))),
        mime,
        q
      );
    });
  };

  const handleDownload = async () => {
    setBusy(true);
    try {
      const canvas = renderTargetCanvas();
      if (!canvas) return;
      const blob = await canvasToBlob(canvas, format);
      const baseName = fileName
        ? fileName.replace(/\.[^.]+$/, '')
        : 'localcut';
      const suffix = mode === 'compose' ? 'scene' : 'cutout';
      triggerDownload(blob, `${baseName}_${suffix}.${format}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyClipboard = async () => {
    setBusy(true);
    try {
      const canvas = renderTargetCanvas();
      if (!canvas) return;
      const blob = await canvasToBlob(canvas, 'png');
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob }),
      ]);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } finally {
      setBusy(false);
    }
  };

  const handleBatchZip = async () => {
    if (cutouts.length === 0) return;
    setBusy(true);
    try {
      const zip = new JSZip();
      for (let i = 0; i < cutouts.length; i++) {
        const item = cutouts[i];
        const c = renderStyledCutout(
          item.croppedBitmap,
          item.alphaMask,
          item.bbox.width,
          item.bbox.height,
          {
            ...item.style,
            background: { ...DEFAULT_STYLE.background, type: 'transparent' },
          }
        );
        const blob = await canvasToBlob(c, 'png');
        const num = String(i + 1).padStart(2, '0');
        zip.file(`cutout_${num}.png`, blob);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      triggerDownload(zipBlob, 'localcut_batch.zip');
    } finally {
      setBusy(false);
    }
  };

  const canExportSingle =
    mode === 'compose'
      ? sceneLayers.length > 0 || sceneTextLayers.length > 0
      : Boolean(sourceBitmap && finalAlpha);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 select-none">
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl text-xs">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Export Full-Resolution Image
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              1:1 native pixel density • Zero downscaling
            </p>
          </div>
          <button
            onClick={() => setExportModalOpen(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Output Dimensions Readout */}
          <div className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5">
            <span className="text-slate-400">Output Dimensions</span>
            <span className="font-mono text-slate-100 font-semibold">
              {outputDimensions.width} × {outputDimensions.height} px
            </span>
          </div>

          {/* Crop Bounds (Extract mode only) */}
          {mode === 'extract' && (
            <div className="space-y-2">
              <label className="font-medium text-slate-300 block">
                Crop Bounds
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setBounds('trim')}
                  className={`py-2 px-3 rounded-lg border text-left cursor-pointer transition-colors ${
                    bounds === 'trim'
                      ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  <div className="font-medium">Trim to Subject</div>
                  <div className="text-[10px] opacity-75">
                    Auto-crop + padding
                  </div>
                </button>
                <button
                  onClick={() => setBounds('original')}
                  className={`py-2 px-3 rounded-lg border text-left cursor-pointer transition-colors ${
                    bounds === 'original'
                      ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  <div className="font-medium">Original Canvas</div>
                  <div className="text-[10px] opacity-75">
                    {imageWidth} × {imageHeight}px
                  </div>
                </button>
              </div>

              {bounds === 'trim' && (
                <div className="space-y-1 pt-1">
                  <div className="flex justify-between text-slate-400">
                    <span>Padding</span>
                    <span className="font-mono text-slate-200">
                      {trimPadding}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={trimPadding}
                    onChange={(e) => setTrimPadding(Number(e.target.value))}
                    className="w-full accent-blue-500 cursor-pointer"
                  />
                </div>
              )}
            </div>
          )}

          {/* Format */}
          <div className="space-y-2">
            <label className="font-medium text-slate-300 block">Format</label>
            <div className="grid grid-cols-3 gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
              {(['png', 'webp', 'jpg'] as ExportFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  onClick={() => setFormat(fmt)}
                  className={`py-1.5 rounded-lg uppercase font-semibold cursor-pointer transition-colors ${
                    format === fmt
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          {/* WebP / JPG Options */}
          {format === 'webp' && (
            <div className="space-y-2.5">
              <label className="flex items-center justify-between text-slate-300 cursor-pointer">
                <span>Lossless WebP</span>
                <input
                  type="checkbox"
                  checked={losslessWebP}
                  onChange={(e) => setLosslessWebP(e.target.checked)}
                  className="accent-blue-500"
                />
              </label>
              {!losslessWebP && (
                <div className="space-y-1">
                  <div className="flex justify-between text-slate-400">
                    <span>Quality</span>
                    <span className="font-mono text-slate-200">{quality}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={quality}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    className="w-full accent-blue-500 cursor-pointer"
                  />
                </div>
              )}
            </div>
          )}

          {format === 'jpg' && (
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span>Quality</span>
                  <span className="font-mono text-slate-200">{quality}%</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-blue-500 cursor-pointer"
                />
              </div>
              {style.background.type === 'transparent' && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Matte Background Color</span>
                  <input
                    type="color"
                    value={jpgMatteColor}
                    onChange={(e) => setJpgMatteColor(e.target.value)}
                    className="w-8 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="px-5 py-4 border-t border-slate-800 bg-slate-950/60 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => void handleDownload()}
              disabled={!canExportSingle || busy}
              className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:pointer-events-none text-white font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>Download {format.toUpperCase()}</span>
            </button>
            <button
              onClick={() => void handleCopyClipboard()}
              disabled={!canExportSingle || busy}
              className="py-2.5 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none text-slate-200 border border-slate-700 font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
              title="Copy PNG to Clipboard"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span className="text-emerald-300">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          {cutouts.length > 0 && (
            <button
              onClick={() => void handleBatchZip()}
              disabled={busy}
              className="w-full py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Archive className="w-4 h-4 text-blue-400" />
              <span>
                Batch Export {cutouts.length} Cutouts (.ZIP)
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
