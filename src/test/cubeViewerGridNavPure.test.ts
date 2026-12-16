import { describe, it, expect } from 'vitest';
import { isTypeToEditKey, stepCellCoord } from '../webviewClient/cubeViewerMonaco/gridNavPure';

describe('stepCellCoord', () => {
  // Sparse visible indices (simulating hidden/collapsed/zero-suppressed rows & cols).
  const rows = [0, 3, 7];
  const cols = [1, 4, 9];

  it('moves in all four directions along rendered indices, skipping hidden ones', () => {
    expect(stepCellCoord({ ri: 3, ci: 4 }, -1, 0, rows, cols)).toEqual({ ri: 0, ci: 4 });
    expect(stepCellCoord({ ri: 3, ci: 4 }, 1, 0, rows, cols)).toEqual({ ri: 7, ci: 4 });
    expect(stepCellCoord({ ri: 3, ci: 4 }, 0, -1, rows, cols)).toEqual({ ri: 3, ci: 1 });
    expect(stepCellCoord({ ri: 3, ci: 4 }, 0, 1, rows, cols)).toEqual({ ri: 3, ci: 9 });
  });

  it('clamps at grid edges when wrapCol is false', () => {
    expect(stepCellCoord({ ri: 0, ci: 1 }, -1, 0, rows, cols)).toEqual({ ri: 0, ci: 1 });
    expect(stepCellCoord({ ri: 0, ci: 1 }, 0, -1, rows, cols)).toEqual({ ri: 0, ci: 1 });
    expect(stepCellCoord({ ri: 7, ci: 9 }, 1, 0, rows, cols)).toEqual({ ri: 7, ci: 9 });
    expect(stepCellCoord({ ri: 7, ci: 9 }, 0, 1, rows, cols)).toEqual({ ri: 7, ci: 9 });
  });

  it('wraps Tab across rows and clamps at the very end / very start', () => {
    expect(stepCellCoord({ ri: 0, ci: 9 }, 0, 1, rows, cols, true)).toEqual({ ri: 3, ci: 1 });
    expect(stepCellCoord({ ri: 3, ci: 1 }, 0, -1, rows, cols, true)).toEqual({ ri: 0, ci: 9 });
    expect(stepCellCoord({ ri: 7, ci: 9 }, 0, 1, rows, cols, true)).toEqual({ ri: 7, ci: 9 });
    expect(stepCellCoord({ ri: 0, ci: 1 }, 0, -1, rows, cols, true)).toEqual({ ri: 0, ci: 1 });
  });

  it('returns null for empty axes or an unknown coordinate', () => {
    expect(stepCellCoord({ ri: 0, ci: 1 }, 1, 0, [], cols)).toBeNull();
    expect(stepCellCoord({ ri: 0, ci: 1 }, 1, 0, rows, [])).toBeNull();
    expect(stepCellCoord({ ri: 2, ci: 4 }, 1, 0, rows, cols)).toBeNull();
  });
});

describe('isTypeToEditKey', () => {
  const plain = (key: string) => ({ key, ctrlKey: false, metaKey: false, altKey: false });

  it('accepts digits, letters, signs and TM1 spread tokens', () => {
    for (const k of ['0', '9', 'a', 'Z', '-', '.', ',', '~', '%', '!']) {
      expect(isTypeToEditKey(plain(k))).toBe(true);
    }
  });

  it('rejects Space, navigation/function keys, modifiers and IME composing', () => {
    expect(isTypeToEditKey(plain(' '))).toBe(false);
    expect(isTypeToEditKey(plain('Enter'))).toBe(false);
    expect(isTypeToEditKey(plain('ArrowDown'))).toBe(false);
    expect(isTypeToEditKey(plain('F2'))).toBe(false);
    expect(isTypeToEditKey({ key: 'c', ctrlKey: true, metaKey: false, altKey: false })).toBe(false);
    expect(isTypeToEditKey({ key: 'v', ctrlKey: false, metaKey: true, altKey: false })).toBe(false);
    expect(isTypeToEditKey({ key: 'a', ctrlKey: false, metaKey: false, altKey: true })).toBe(false);
    expect(isTypeToEditKey({ key: 'a', ctrlKey: false, metaKey: false, altKey: false, isComposing: true })).toBe(false);
  });

  it('accepts characters typed with AltGr (Ctrl+Alt on Windows), but not Ctrl+Alt shortcuts', () => {
    expect(isTypeToEditKey({ key: '~', ctrlKey: true, metaKey: false, altKey: true, altGraph: true })).toBe(true);
    expect(isTypeToEditKey({ key: '@', ctrlKey: false, metaKey: false, altKey: false, altGraph: true })).toBe(true);
    expect(isTypeToEditKey({ key: 'q', ctrlKey: true, metaKey: false, altKey: true, altGraph: false })).toBe(false);
    expect(isTypeToEditKey({ key: '~', ctrlKey: false, metaKey: true, altKey: false, altGraph: true })).toBe(false);
  });
});
