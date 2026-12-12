import React, { useRef } from 'react';
import { Pipette, Upload, X } from 'lucide-react';
import { useEditorStore } from '../../store/useEditorStore';
import type { BackgroundType, OutlinePosition } from '../../types/editor';
import { decodeImageFileToBitmap } from '../../utils/imageLoader';

export const RightInspector: React.FC = () => {
  const bgFileRef = useRef<HTMLInputElement>(null);

  const {
    inspectorOpen,
    setInspectorOpen,
    style,
    eyedropperTarget,
    setEyedropperTarget,
    updateEdgeRefine,
    updateOutline,
    updateBackground,
    updateShadow,
  } = useEditorStore();

  if (!inspectorOpen) return null;

  const { edgeRefine, outline, background, shadow } = style;

  const handleBgImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const bitmap = await decodeImageFileToBitmap(file);
    const url = URL.createObjectURL(file);
    updateBackground({
      type: 'image',
      customImageBitmap: bitmap,
      customImageUrl: url,
    });
    e.target.value = '';
  };

  return (
    <div
      onClick={() => setInspectorOpen(false)}
      className="fixed inset-0 z-40 bg-black/50 md:static md:inset-auto md:bg-transparent md:z-10 flex items-end md:items-stretch justify-end"
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[75dvh] rounded-t-2xl md:rounded-none md:max-h-none md:w-76 shrink-0 border-t md:border-t-0 md:border-l border-slate-800 bg-slate-900/98 md:bg-slate-900/95 flex flex-col md:h-full overflow-y-auto select-none shadow-2xl md:shadow-none"
      >
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between sticky top-0 bg-slate-900/95 z-10">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Style & Edge Inspector
          </h2>
          <button
            onClick={() => setInspectorOpen(false)}
            className="p-1.5 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

      <div className="p-4 space-y-6 text-xs">
        {/* 1. Edge Refinement */}
        <section className="space-y-3">
          <h3 className="font-semibold text-slate-200">Edge Refinement</h3>
          <div className="space-y-1">
            <div className="flex justify-between text-slate-400">
              <span>Contract / Expand</span>
              <span className="font-mono text-slate-200">
                {edgeRefine.expandContract > 0
                  ? `+${edgeRefine.expandContract}`
                  : edgeRefine.expandContract}
                px
              </span>
            </div>
            <input
              type="range"
              min={-15}
              max={15}
              step={1}
              value={edgeRefine.expandContract}
              onChange={(e) =>
                updateEdgeRefine({ expandContract: Number(e.target.value) })
              }
              className="w-full accent-blue-500 cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-slate-400">
              <span>Feather</span>
              <span className="font-mono text-slate-200">
                {edgeRefine.feather}px
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={20}
              step={1}
              value={edgeRefine.feather}
              onChange={(e) =>
                updateEdgeRefine({ feather: Number(e.target.value) })
              }
              className="w-full accent-blue-500 cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-slate-400">
              <span>Decontaminate Edges</span>
              <span className="font-mono text-slate-200">
                {edgeRefine.decontaminate}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={edgeRefine.decontaminate}
              onChange={(e) =>
                updateEdgeRefine({ decontaminate: Number(e.target.value) })
              }
              className="w-full accent-blue-500 cursor-pointer"
            />
          </div>
        </section>

        <div className="h-px bg-slate-800" />

        {/* 2. Sticker / Subject Outline */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-200">Sticker Outline</h3>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={outline.enabled}
                onChange={(e) => updateOutline({ enabled: e.target.checked })}
                className="sr-only peer"
              />
              <div className="w-8 h-4 bg-slate-700 peer-checked:bg-blue-600 rounded-full after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:after:translate-x-4" />
            </label>
          </div>

          {outline.enabled && (
            <div className="space-y-3 pl-1">
              <div className="space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span>Width</span>
                  <span className="font-mono text-slate-200">
                    {outline.width}px
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={outline.width}
                  onChange={(e) =>
                    updateOutline({ width: Number(e.target.value) })
                  }
                  className="w-full accent-blue-500 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Color</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={outline.color}
                    onChange={(e) => updateOutline({ color: e.target.value })}
                    className="w-7 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={outline.color}
                    onChange={(e) => updateOutline({ color: e.target.value })}
                    className="w-20 px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono text-[11px] text-slate-200"
                  />
                  <button
                    onClick={() =>
                      setEyedropperTarget(
                        eyedropperTarget === 'outline' ? null : 'outline'
                      )
                    }
                    title="Pick color from image"
                    className={`p-1.5 rounded border cursor-pointer ${
                      eyedropperTarget === 'outline'
                        ? 'bg-blue-600 border-blue-500 text-white'
                        : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                    }`}
                  >
                    <Pipette className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-slate-400">Position</span>
                <div className="grid grid-cols-3 gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
                  {(['outside', 'center', 'inside'] as OutlinePosition[]).map(
                    (pos) => (
                      <button
                        key={pos}
                        onClick={() => updateOutline({ position: pos })}
                        className={`py-1 rounded text-[11px] capitalize cursor-pointer transition-colors ${
                          outline.position === pos
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {pos}
                      </button>
                    )
                  )}
                </div>
              </div>
            </div>
          )}
        </section>

        <div className="h-px bg-slate-800" />

        {/* 3. Background Fill */}
        <section className="space-y-3">
          <h3 className="font-semibold text-slate-200">Background Fill</h3>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ['transparent', 'Transparent'],
                ['solid', 'Solid Color'],
                ['gradient', 'Gradient'],
                ['image', 'Custom Image'],
                ['blurred_original', 'Blur Original'],
              ] as [BackgroundType, string][]
            ).map(([type, label]) => (
              <button
                key={type}
                onClick={() => updateBackground({ type })}
                className={`px-2 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                  background.type === type
                    ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {background.type === 'solid' && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-slate-400">Fill Color</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={background.solidColor}
                  onChange={(e) =>
                    updateBackground({ solidColor: e.target.value })
                  }
                  className="w-7 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
                />
                <input
                  type="text"
                  value={background.solidColor}
                  onChange={(e) =>
                    updateBackground({ solidColor: e.target.value })
                  }
                  className="w-20 px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono text-[11px] text-slate-200"
                />
                <button
                  onClick={() =>
                    setEyedropperTarget(
                      eyedropperTarget === 'solid_bg' ? null : 'solid_bg'
                    )
                  }
                  title="Sample from image"
                  className={`p-1.5 rounded border cursor-pointer ${
                    eyedropperTarget === 'solid_bg'
                      ? 'bg-blue-600 border-blue-500 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  <Pipette className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {background.type === 'gradient' && (
            <div className="space-y-2.5 pt-1">
              <div className="grid grid-cols-2 gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
                {(['linear', 'radial'] as const).map((gType) => (
                  <button
                    key={gType}
                    onClick={() =>
                      updateBackground({
                        gradient: { ...background.gradient, type: gType },
                      })
                    }
                    className={`py-1 rounded text-[11px] capitalize cursor-pointer ${
                      background.gradient.type === gType
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    {gType}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Stops</span>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={background.gradient.color1}
                    onChange={(e) =>
                      updateBackground({
                        gradient: {
                          ...background.gradient,
                          color1: e.target.value,
                        },
                      })
                    }
                    className="w-7 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
                  />
                  <input
                    type="color"
                    value={background.gradient.color2}
                    onChange={(e) =>
                      updateBackground({
                        gradient: {
                          ...background.gradient,
                          color2: e.target.value,
                        },
                      })
                    }
                    className="w-7 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
                  />
                </div>
              </div>
              {background.gradient.type === 'linear' && (
                <div className="space-y-1">
                  <div className="flex justify-between text-slate-400">
                    <span>Angle</span>
                    <span className="font-mono text-slate-200">
                      {background.gradient.angle}°
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    value={background.gradient.angle}
                    onChange={(e) =>
                      updateBackground({
                        gradient: {
                          ...background.gradient,
                          angle: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full accent-blue-500 cursor-pointer"
                  />
                </div>
              )}
            </div>
          )}

          {background.type === 'image' && (
            <div className="pt-1">
              <input
                ref={bgFileRef}
                type="file"
                accept="image/*,.heic,.heif"
                className="hidden"
                onChange={handleBgImageUpload}
              />
              <button
                onClick={() => bgFileRef.current?.click()}
                className="w-full py-2 px-3 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {background.customImageBitmap
                    ? 'Replace Background Image'
                    : 'Upload Background Image'}
                </span>
              </button>
            </div>
          )}

          {background.type === 'blurred_original' && (
            <div className="space-y-1 pt-1">
              <div className="flex justify-between text-slate-400">
                <span>Blur Radius</span>
                <span className="font-mono text-slate-200">
                  {background.blurRadius}px
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={50}
                value={background.blurRadius}
                onChange={(e) =>
                  updateBackground({ blurRadius: Number(e.target.value) })
                }
                className="w-full accent-blue-500 cursor-pointer"
              />
            </div>
          )}
        </section>

        <div className="h-px bg-slate-800" />

        {/* 4. Drop Shadow */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-200">Drop Shadow</h3>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={shadow.enabled}
                onChange={(e) => updateShadow({ enabled: e.target.checked })}
                className="sr-only peer"
              />
              <div className="w-8 h-4 bg-slate-700 peer-checked:bg-blue-600 rounded-full after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:after:translate-x-4" />
            </label>
          </div>

          {shadow.enabled && (
            <div className="space-y-2.5 pl-1">
              <div className="space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span>Offset X</span>
                  <span className="font-mono text-slate-200">
                    {shadow.offsetX}px
                  </span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  value={shadow.offsetX}
                  onChange={(e) =>
                    updateShadow({ offsetX: Number(e.target.value) })
                  }
                  className="w-full accent-blue-500 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span>Offset Y</span>
                  <span className="font-mono text-slate-200">
                    {shadow.offsetY}px
                  </span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  value={shadow.offsetY}
                  onChange={(e) =>
                    updateShadow({ offsetY: Number(e.target.value) })
                  }
                  className="w-full accent-blue-500 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span>Blur</span>
                  <span className="font-mono text-slate-200">
                    {shadow.blur}px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={60}
                  value={shadow.blur}
                  onChange={(e) =>
                    updateShadow({ blur: Number(e.target.value) })
                  }
                  className="w-full accent-blue-500 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span>Opacity</span>
                  <span className="font-mono text-slate-200">
                    {Math.round(shadow.opacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={shadow.opacity}
                  onChange={(e) =>
                    updateShadow({ opacity: Number(e.target.value) })
                  }
                  className="w-full accent-blue-500 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-slate-400">Color</span>
                <input
                  type="color"
                  value={shadow.color}
                  onChange={(e) => updateShadow({ color: e.target.value })}
                  className="w-7 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
                />
              </div>
            </div>
          )}
        </section>
      </div>
      </aside>
    </div>
  );
};
