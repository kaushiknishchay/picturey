import { useEffect } from 'react';
import { SceneComposerCanvas } from './components/canvas/SceneComposerCanvas';
import { SegmentationCanvas } from './components/canvas/SegmentationCanvas';
import { BottomCutoutTray } from './components/layout/BottomCutoutTray';
import { LeftToolRail } from './components/layout/LeftToolRail';
import { RightInspector } from './components/layout/RightInspector';
import { TopBar } from './components/layout/TopBar';
import { BatchModal } from './components/modals/BatchModal';
import { ErrorModal } from './components/modals/ErrorModal';
import { ExportModal } from './components/modals/ExportModal';
import { LoadingOverlay } from './components/modals/LoadingOverlay';
import { WelcomeScreen } from './components/modals/WelcomeScreen';
import { useEditorStore } from './store/useEditorStore';

export function App() {
  const { hasStarted, startApp, initApp, mode, undo, redo, loadImageFile } =
    useEditorStore();

  useEffect(() => {
    if (hasStarted) {
      void initApp();
    }
  }, [hasStarted, initApp]);

  // Global keyboard shortcuts for Undo/Redo & Ctrl+V clipboard image paste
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
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            if (!useEditorStore.getState().hasStarted) {
              void startApp().then(() => loadImageFile(file));
            } else {
              void loadImageFile(file);
            }
            break;
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, [undo, redo, loadImageFile, startApp]);

  return (
    <div className="h-[100dvh] w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      <TopBar />

      <div className="flex-1 flex flex-col-reverse md:flex-row min-h-0 overflow-hidden">
        <LeftToolRail />
        <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden relative">
          {mode === 'extract' ? (
            <SegmentationCanvas />
          ) : (
            <SceneComposerCanvas />
          )}
          <RightInspector />
        </div>
      </div>

      <BottomCutoutTray />
      <ExportModal />
      <BatchModal />
      <LoadingOverlay />
      <ErrorModal />
      <WelcomeScreen />
    </div>
  );
}

export default App;
