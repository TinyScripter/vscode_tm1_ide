import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.hoisted(() => {
  class FakeInput {
    type = '';
    value = '';
    size = 0;
    style: { textAlign: string } = { textAlign: '' };
    onkeydown: ((ev: unknown) => void) | null = null;
    onblur: (() => void) | null = null;
    selectedAll = false;
    caretRange: [number, number] | null = null;
    focus(): void {}
    select(): void { this.selectedAll = true; }
    setSelectionRange(start: number, end: number): void { this.caretRange = [start, end]; }
  }
  (globalThis as unknown as { window?: unknown }).window = {
    addEventListener: () => {},
  };
  (globalThis as unknown as { document?: unknown }).document = {
    createElement: (_tag: string) => new FakeInput(),
    querySelector: () => null,
    activeElement: null,
  };
});

vi.mock('../webviewClient/cubeViewerMonaco/vscodeApi', () => ({
  vscode: { postMessage: vi.fn() },
}));
vi.mock('../webviewClient/cubeViewerMonaco/dom', () => ({
  getRefs: vi.fn(),
  showToast: vi.fn(),
  refreshTdClassByValue: vi.fn(),
}));
vi.mock('../webviewClient/cubeViewerMonaco/selection', () => ({
  moveSelection: vi.fn(),
}));

const { sendCellEditSpy } = vi.hoisted(() => ({ sendCellEditSpy: vi.fn() }));
vi.mock('../webviewClient/cubeViewerMonaco/actions', () => ({
  sendCellEdit: sendCellEditSpy,
  sendSpread: vi.fn(),
  getTitleAssignments: vi.fn(() => ({})),
}));

import { state } from '../webviewClient/cubeViewerMonaco/state';
import { startEdit, cancelEdit, isEditing, setOnCommitMove } from '../webviewClient/cubeViewerMonaco/editor';

function makeTd(ri: number, ci: number, textContent: string): { td: any; getInput: () => any } {
  const children: any[] = [];
  const td: any = {
    dataset: { ri: String(ri), ci: String(ci) },
    className: 'cell-numeric',
    textContent,
    innerHTML: '',
    classList: { contains: () => false },
    appendChild: (c: unknown) => { children.push(c); return c; },
  };
  return { td, getInput: () => children[children.length - 1] };
}

function seedMatrix(rawValue: string, displayValue: string): void {
  state.dimensions = ['D1', 'D2'];
  state.lastMatrix = {
    rowElements: ['A'], colElements: ['B'],
    values: { '0,0': displayValue }, rawValues: { '0,0': rawValue },
    rowTuples: [['A']], colTuples: [['B']],
    rowDims: ['D1'], colDims: ['D2'],
    cellFlags: {},
  } as any;
}

describe('cube viewer editor — Excel/PAW type-to-edit & commit navigation', () => {
  beforeEach(() => {
    sendCellEditSpy.mockReset();
    setOnCommitMove(null);
  });

  afterEach(() => {
    cancelEdit();
    setOnCommitMove(null);
  });

  it('type-to-edit seeds the typed character with caret at end and commits against original value', () => {
    seedMatrix('100', '100');
    const { td, getInput } = makeTd(0, 0, '100');
    startEdit(td, { initialText: '5' });
    const input = getInput();
    expect(isEditing()).toBe(true);
    expect(input.value).toBe('5');
    expect(input.selectedAll).toBe(false);
    expect(input.caretRange).toEqual([1, 1]);

    input.value = '50';
    input.onkeydown!({ key: 'Enter', shiftKey: false, preventDefault: () => {} });
    expect(isEditing()).toBe(false);
    expect(sendCellEditSpy).toHaveBeenCalledTimes(1);
    expect(sendCellEditSpy.mock.calls[0][0].value).toBe(50);
  });

  it('Escape during type-to-edit restores the original cell display without writing', () => {
    seedMatrix('100', '100,00');
    const { td, getInput } = makeTd(0, 0, '100,00');
    startEdit(td, { initialText: '9' });
    getInput().onkeydown!({ key: 'Escape', preventDefault: () => {} });
    expect(isEditing()).toBe(false);
    expect(td.textContent).toBe('100,00');
    expect(sendCellEditSpy).not.toHaveBeenCalled();
  });

  it('F2 (caretAtEnd) keeps the full raw value and puts caret at the end without selecting all', () => {
    seedMatrix('1234.5', '1.234,50');
    const { td, getInput } = makeTd(0, 0, '1.234,50');
    startEdit(td, { caretAtEnd: true });
    const input = getInput();
    expect(input.value).toBe('1234.5');
    expect(input.selectedAll).toBe(false);
    expect(input.caretRange).toEqual([6, 6]);
  });

  it('Enter / Shift+Enter / Tab / Shift+Tab trigger post-commit navigation with the right deltas', () => {
    const moveSpy = vi.fn();
    setOnCommitMove(moveSpy);
    seedMatrix('10', '10');

    const runKey = (key: string, shiftKey: boolean) => {
      const { td, getInput } = makeTd(0, 0, '10');
      startEdit(td);
      getInput().onkeydown!({ key, shiftKey, preventDefault: () => {} });
    };

    runKey('Enter', false);
    runKey('Enter', true);
    runKey('Tab', false);
    runKey('Tab', true);

    expect(moveSpy.mock.calls).toEqual([
      [0, 0, 1, 0, false],
      [0, 0, -1, 0, false],
      [0, 0, 0, 1, true],
      [0, 0, 0, -1, true],
    ]);
  });
});
