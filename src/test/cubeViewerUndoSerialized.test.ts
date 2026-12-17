/**
 * Review F80: two quick Ctrl+Z before the host answered the first shared the
 * one `pendingUndo` slot; cancelling both lost the first entry and left both
 * cells pending. Undo now waits for the answer to the previous one.
 * No jsdom in this project: window, document and the cells are hand-rolled.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { keydown, tds } = vi.hoisted(() => {
  const keydown: Array<(ev: unknown) => void> = [];
  const tds = new Map<string, { dataset: Record<string, string>; classList: { add: () => void; remove: () => void }; textContent: string }>();
  (globalThis as unknown as { window: unknown }).window = {
    addEventListener: (type: string, h: (ev: unknown) => void) => { if (type === 'keydown') { keydown.push(h); } },
  };
  (globalThis as unknown as { document: unknown }).document = {
    activeElement: null,
    querySelector: (sel: string) => {
      const m = /data-ri="(\d+)"\]\[data-ci="(\d+)"/.exec(sel);
      return m ? tds.get(`${m[1]},${m[2]}`) ?? null : null;
    },
    querySelectorAll: () => [],
  };
  return { keydown, tds };
});

const sendCellEdit = vi.fn();
vi.mock('../webviewClient/cubeViewerMonaco/actions', () => ({
  sendCellEdit: (...a: unknown[]) => sendCellEdit(...a),
  sendResolvePicklist: vi.fn(), sendFetchCellPicklist: vi.fn(), sendSpread: vi.fn(), getTitleAssignments: vi.fn(() => ({})),
}));
vi.mock('../webviewClient/cubeViewerMonaco/dom', () => ({
  getRefs: vi.fn(() => ({})), refreshTdClassByValue: vi.fn(), showToast: vi.fn(),
}));
vi.mock('../webviewClient/cubeViewerMonaco/selection', () => ({ moveSelection: vi.fn(), anchorCell: vi.fn() }));

import { wireUndoShortcut, onUndoCancelled, onUndoWritten } from '../webviewClient/cubeViewerMonaco/editor';
import { undoStack } from '../webviewClient/cubeViewerMonaco/pureBridge';

const ctrlZ = (): void => {
  const ev = { key: 'z', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, preventDefault: () => {} };
  keydown.forEach((h) => h(ev));
};
const entry = (ri: number, ci: number) => ({ coordinates: ['x'], oldValue: '1', newValue: '2', ri, ci });

describe('cell undo: one at a time', () => {
  wireUndoShortcut();
  beforeEach(() => {
    undoStack.clear();
    sendCellEdit.mockReset();
    tds.clear();
    for (const k of ['0,0', '1,0']) {
      tds.set(k, { dataset: {}, classList: { add: () => {}, remove: () => {} }, textContent: '2' });
    }
  });

  it('a second Ctrl+Z waits; a cancelled undo goes back on the stack', () => {
    undoStack.push(entry(0, 0));
    undoStack.push(entry(1, 0));
    ctrlZ();
    ctrlZ();
    expect(sendCellEdit).toHaveBeenCalledTimes(1);
    expect(undoStack.size()).toBe(1);
    onUndoCancelled(1, 0);
    expect(undoStack.size()).toBe(2);
    expect(tds.get('1,0')!.dataset.pendingOld).toBeUndefined();
    ctrlZ();
    expect(sendCellEdit).toHaveBeenCalledTimes(2);
    onUndoCancelled(1, 0);
  });

  it('the write answer frees the next undo', () => {
    undoStack.push(entry(0, 0));
    undoStack.push(entry(1, 0));
    ctrlZ();
    onUndoWritten(1, 0);
    ctrlZ();
    expect(sendCellEdit).toHaveBeenCalledTimes(2);
    expect(sendCellEdit.mock.calls[1][0]).toMatchObject({ ri: 0, ci: 0 });
    onUndoWritten(0, 0);
  });
});
