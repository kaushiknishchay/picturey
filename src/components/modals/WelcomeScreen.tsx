import React from 'react';
import {
  ArrowRight,
  Layers,
  MousePointerClick,
  Paintbrush,
  Scissors,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { useEditorStore } from '../../store/useEditorStore';

export const WelcomeScreen: React.FC = () => {
  const { hasStarted, startApp } = useEditorStore();

  if (hasStarted) return null;

  const features = [
    {
      icon: <MousePointerClick className="w-4 h-4 text-blue-400" />,
      title: 'Smart AI Selection',
      desc: '1-click Auto Subject, Click (+/−), Box, Polygon/Lasso, and Magic Eraser.',
    },
    {
      icon: <Paintbrush className="w-4 h-4 text-emerald-400" />,
      title: 'Precision Edge Polish',
      desc: '60fps Paint/Erase brush, Feather, Expand/Contract, and Color Spill Removal.',
    },
    {
      icon: <Layers className="w-4 h-4 text-purple-400" />,
      title: 'Stickers & Scene Composer',
      desc: 'Smooth outlines, drop shadows, custom backgrounds, text layers & social presets.',
    },
    {
      icon: <Sparkles className="w-4 h-4 text-amber-400" />,
      title: 'Zero Limits • 1:1 Native Export',
      desc: 'PNG, WebP, JPG, Batch .ZIP, and iPhone HEIC/HEIF—never downscaled or watermarked.',
    },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto select-none">
      <main className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl p-6 sm:p-8 space-y-6 my-auto">
        {/* Hero */}
        <header className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
            <Scissors className="w-7 h-7" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100">
                Picturey
              </h1>
              <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30">
                100% On-Device
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Free offline AI background remover, cutout studio, sticker maker,
              and scene composer—running strictly in your browser.
            </p>
          </div>
        </header>

        {/* Feature Grid */}
        <section
          aria-label="Capabilities"
          className="grid grid-cols-1 sm:grid-cols-2 gap-3"
        >
          {features.map((f) => (
            <div
              key={f.title}
              className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/90 space-y-1.5"
            >
              <div className="flex items-center gap-2">
                {f.icon}
                <h2 className="text-xs font-semibold text-slate-200">
                  {f.title}
                </h2>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {f.desc}
              </p>
            </div>
          ))}
        </section>

        {/* Privacy & Offline Badges + Start CTA */}
        <footer className="pt-2 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              Photos never leave your device
            </span>
            <span className="flex items-center gap-1.5">
              <WifiOff className="w-3.5 h-3.5 text-blue-400" />
              Works offline after first load
            </span>
          </div>

          <button
            onClick={() => void startApp()}
            className="w-full sm:w-auto px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20 transition-colors cursor-pointer shrink-0"
          >
            <span>Start Editing</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </footer>
      </main>
    </div>
  );
};
