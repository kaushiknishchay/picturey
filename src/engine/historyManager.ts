import type { PromptBox, PromptPoint, RawSamMasks } from '../types/editor';

export interface HistorySnapshot {
  promptPoints: PromptPoint[];
  promptBox: PromptBox | null;
  granularity: 0 | 1 | 2;
  rawMasks: RawSamMasks | null;
  committedAiAlpha: Uint8ClampedArray | null;
  lastPointLabel: 0 | 1;
  aiAlpha: Uint8ClampedArray | null;
  manualDelta: Int16Array | null;
}

const MAX_HISTORY = 15;

export class HistoryManager {
  private undoStack: HistorySnapshot[] = [];
  private redoStack: HistorySnapshot[] = [];

  push(snapshot: HistorySnapshot): void {
    this.undoStack.push(this.cloneSnapshot(snapshot));
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(current: HistorySnapshot): HistorySnapshot | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(this.cloneSnapshot(current));
    return this.cloneSnapshot(prev);
  }

  redo(current: HistorySnapshot): HistorySnapshot | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(this.cloneSnapshot(current));
    return this.cloneSnapshot(next);
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  private cloneSnapshot(s: HistorySnapshot): HistorySnapshot {
    return {
      promptPoints: s.promptPoints.map((p) => ({ ...p })),
      promptBox: s.promptBox ? { ...s.promptBox } : null,
      granularity: s.granularity,
      // rawMasks, committedAiAlpha, and aiAlpha are never mutated in-place, so sharing references avoids multi-MB copies
      rawMasks: s.rawMasks,
      committedAiAlpha: s.committedAiAlpha,
      lastPointLabel: s.lastPointLabel,
      aiAlpha: s.aiAlpha,
      manualDelta: s.manualDelta ? new Int16Array(s.manualDelta) : null,
    };
  }
}
