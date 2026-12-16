/**
 * Excel / Planning Analytics Workspace (PAW) style keyboard interaction for
 * the cube grid:
 *  - Arrow keys navigate visible cells (Shift+Arrow extends the selection)
 *  - Tab / Shift+Tab move horizontally across columns (wrapping across rows)
 *  - Typing any printable character on a selected cell starts editing immediately
 *    with that character (type-to-edit — no double-click needed)
 *  - F2 edits the current value in place (caret at end); Enter starts editing
 *  - After committing inside the inline editor, Enter / Shift+Enter move down/up
 *    and Tab / Shift+Tab move right/left
 *  - Single-clicking the picklist arrow on a picklist cell opens its dropdown
 */

import { state } from './state';
import { focusIsInput, getRefs } from './dom';
import { isEditing, setOnCommitMove, startEdit } from './editor';
import { extendSelectionTo, findDataCell, getSelectionFocus, selectSingleCell } from './selection';
import { isTypeToEditKey, stepCellCoord } from './gridNavPure';

function _hasOpenOverlay(): boolean {
  if (document.querySelector('.modal-overlay.visible')) { return true; }
  if (document.querySelector('.title-combo-pop')) { return true; }
  const ctx = document.getElementById('ctx-menu');
  if (ctx && ctx.style.display === 'block') { return true; }
  const spread = document.getElementById('ctx-spread-menu');
  if (spread && spread.style.display === 'block') { return true; }
  return false;
}

function _moveFrom(ri: number, ci: number, deltaRow: number, deltaCol: number, wrapCol: boolean): void {
  const next = stepCellCoord(
    { ri, ci }, deltaRow, deltaCol,
    state.renderedRowIdx, state.renderedColIdx, wrapCol,
  );
  if (next) { selectSingleCell(next.ri, next.ci); }
}

const ARROW_DELTA: Record<string, readonly [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

export function wireGridKeyboard(): void {
  setOnCommitMove(_moveFrom);

  // Clicking directly on the picklist arrow indicator (right edge of a picklist
  // cell) opens the dropdown on a single click without interfering with normal
  // cell selection or drag-selection across the cell body.
  const refs = getRefs();
  refs.gridContainer.addEventListener('click', (ev: MouseEvent) => {
    if (ev.button !== 0 || ev.shiftKey || ev.ctrlKey || ev.metaKey || isEditing()) { return; }
    if (!state.selection || state.selection.size !== 1) { return; }
    const tgt = ev.target as Element | null;
    const td = tgt?.closest<HTMLTableCellElement>('td.cell-picklist[data-ri][data-ci]');
    if (!td || td.classList.contains('row-label')) { return; }
    const rect = td.getBoundingClientRect();
    if (ev.clientX >= rect.right - 18) {
      startEdit(td);
    }
  });

  window.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (isEditing() || focusIsInput() || _hasOpenOverlay()) { return; }
    const anchor = state.selectionAnchor;
    if (!anchor || !state.lastMatrix) { return; }

    const arrow = ARROW_DELTA[ev.key];
    if (arrow) {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) { return; }
      ev.preventDefault();
      const base = ev.shiftKey ? (getSelectionFocus() ?? anchor) : anchor;
      const next = stepCellCoord(
        base, arrow[0], arrow[1],
        state.renderedRowIdx, state.renderedColIdx, false,
      );
      if (!next) { return; }
      if (ev.shiftKey) { extendSelectionTo(next.ri, next.ci); }
      else { selectSingleCell(next.ri, next.ci); }
      return;
    }

    if (ev.key === 'Tab') {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) { return; }
      ev.preventDefault();
      _moveFrom(anchor.ri, anchor.ci, 0, ev.shiftKey ? -1 : 1, true);
      return;
    }

    if (ev.key === 'F2') {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) { return; }
      ev.preventDefault();
      const td = findDataCell(anchor.ri, anchor.ci);
      if (td) { startEdit(td, { caretAtEnd: true }); }
      return;
    }

    if (ev.key === 'Enter') {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) { return; }
      ev.preventDefault();
      if (ev.shiftKey) {
        _moveFrom(anchor.ri, anchor.ci, -1, 0, false);
        return;
      }
      const td = findDataCell(anchor.ri, anchor.ci);
      if (td) { startEdit(td); }
      return;
    }

    if (isTypeToEditKey(ev)) {
      ev.preventDefault();
      // Collapse any multi-cell selection to the anchor cell before editing, matching Excel.
      const td = state.selection.size > 1
        ? selectSingleCell(anchor.ri, anchor.ci)
        : findDataCell(anchor.ri, anchor.ci);
      if (td) { startEdit(td, { initialText: ev.key }); }
    }
  });
}
