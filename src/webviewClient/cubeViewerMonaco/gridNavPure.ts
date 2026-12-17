/**
 * Pure Excel/PAW-style grid keyboard navigation and type-to-edit helpers
 * (no DOM, no vscode). Consumed by gridKeyboard.ts.
 */

export interface CellCoord {
  ri: number;
  ci: number;
}

/**
 * Compute the adjacent visible cell coordinate in rendered row/column order.
 * Operates on `rowIdx` / `colIdx` (not raw matrix indices) so collapsed or
 * zero-suppressed rows/columns are skipped transparently.
 *
 * When `wrapCol` is true (Tab / Shift+Tab), stepping past the right edge wraps
 * to the first column of the next row and stepping before the left edge wraps
 * to the last column of the previous row.
 */
export function stepCellCoord(
  current: CellCoord,
  deltaRow: number,
  deltaCol: number,
  rowIdx: readonly number[],
  colIdx: readonly number[],
  wrapCol = false,
): CellCoord | null {
  if (rowIdx.length === 0 || colIdx.length === 0) { return null; }
  const rPos = rowIdx.indexOf(current.ri);
  const cPos = colIdx.indexOf(current.ci);
  if (rPos < 0 || cPos < 0) { return null; }

  let nextR = rPos + deltaRow;
  let nextC = cPos + deltaCol;

  if (wrapCol && deltaRow === 0 && deltaCol !== 0) {
    if (nextC >= colIdx.length) {
      if (rPos + 1 < rowIdx.length) {
        nextR = rPos + 1;
        nextC = 0;
      } else {
        nextC = colIdx.length - 1;
      }
    } else if (nextC < 0) {
      if (rPos - 1 >= 0) {
        nextR = rPos - 1;
        nextC = colIdx.length - 1;
      } else {
        nextC = 0;
      }
    }
  }

  nextR = Math.max(0, Math.min(rowIdx.length - 1, nextR));
  nextC = Math.max(0, Math.min(colIdx.length - 1, nextC));
  return { ri: rowIdx[nextR], ci: colIdx[nextC] };
}

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  /** `getModifierState('AltGraph')`: the AltGr key is held. */
  altGraph?: boolean;
}

/**
 * True when a keydown event represents a printable character that should start
 * Excel-style type-to-edit on the currently selected cell.
 * Excludes Space so pressing Space never silently overwrites a cell value with
 * whitespace (use Delete/Backspace to clear, or F2 to edit in place).
 * AltGr arrives as Ctrl+Alt on Windows; the characters it types (`~`, `@`, `|`
 * on a German layout) are input, not a shortcut, so they still count.
 */
export function isTypeToEditKey(ev: KeyLike): boolean {
  if (ev.metaKey || ev.isComposing) { return false; }
  if ((ev.ctrlKey || ev.altKey) && !ev.altGraph) { return false; }
  return ev.key.length === 1 && ev.key !== ' ';
}
