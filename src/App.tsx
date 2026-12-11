import { useEffect } from 'react';
import { SceneComposerCanvas } from './components/canvas/SceneComposerCanvas';
import { SegmentationCanvas } from './components/canvas/SegmentationCanvas';
import { BottomCutoutTray } from './components/layout/BottomCutoutTray';
import { LeftToolRail } from './components/layout/LeftToolRail';
import { RightInspector } from './components/layout/RightInspector';
import { TopBar } from './components/layout/TopBar';
import { ExportModal } from './components/modals/ExportModal';
import { useEditorStore } from './store/useEditorStore';

export function App() {
  const { initApp, mode, undo, redo } = useEditorStore();

  useEffect(() => {
    void initApp();
  }, [initApp]);

  // Global keyboard shortcuts for Undo/Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      <TopBar />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <LeftToolRail />
        {mode === 'extract' ? (
          <SegmentationCanvas />
        ) : (
          <SceneComposerCanvas />
        )}
        <RightInspector />
      </div>

      <BottomCutoutTray />
      <ExportModal />
    </div>
  );
}

export default App;
