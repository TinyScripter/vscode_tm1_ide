/**
 * Excel / Planning Analytics Workspace (PAW) style keyboard interaction for
 * the cube grid:
 *  - Arrow keys navigate visible cells (Shift+Arrow extends the selection)
 *  - Tab / Shift+Tab move horizontally across columns (wrapping across rows);
 *    at the first/last cell Tab leaves the grid as usual, so focus is never trapped
 *  - Enter / Shift+Enter move down/up, as in Excel
 *  - Typing any printable character on a selected cell starts editing immediately
 *    with that character (type-to-edit — no double-click needed)
 *  - F2 edits the current value in place (caret at end)
 *  - After committing inside the inline editor, Enter / Shift+Enter move down/up
 *    and Tab / Shift+Tab move right/left
 *  - Single-clicking the picklist arrow on a picklist cell opens its dropdown
 * Keys act on the grid only while no other control (toolbar button, dropdown)
 * holds the focus.
 */

import { state } from './state';
import { focusIsInput, getRefs } from './dom';
import { isEditing, setOnCommitMove, startEdit } from './editor';
import { extendSelectionTo, findDataCell, getSelectionFocus, selectSingleCell } from './selection';
import { isTypeToEditKey, stepCellCoord } from './gridNavPure';

function _hasOpenOverlay(): boolean {
  if (document.querySelector('[aria-modal="true"], .modal-overlay.visible')) { return true; }
  if (document.querySelector('.title-combo-pop')) { return true; }
  const ctx = document.getElementById('ctx-menu');
  if (ctx && ctx.style.display === 'block') { return true; }
  const spread = document.getElementById('ctx-spread-menu');
  if (spread && spread.style.display === 'block') { return true; }
  return false;
}

/** True while a control outside the grid (e.g. a toolbar button) holds the
 *  focus: its own keys (Tab, Enter, Space, arrows) then belong to it. */
function _focusOnOtherControl(grid: HTMLElement): boolean {
  const ae = document.activeElement;
  return !!ae && ae !== document.body && !grid.contains(ae);
}

function _moveFrom(ri: number, ci: number, deltaRow: number, deltaCol: number, wrapCol: boolean): void {
  const next = stepCellCoord(
    { ri, ci }, deltaRow, deltaCol,
    state.renderedRowIdx, state.renderedColIdx, wrapCol,
  );
  if (next) { selectSingleCell(next.ri, next.ci); }
}

/**
 * Run `fn` on the cell's `<td>`. The virtual scroller only renders the rows
 * near the viewport: for a cell outside it, scroll it into view first and wait
 * for the scroll-driven re-render (scroll event, then one animation frame in
 * grid.ts), so the keystroke is not lost.
 */
function _withDataCell(ri: number, ci: number, fn: (td: HTMLTableCellElement) => void): void {
  const td = findDataCell(ri, ci);
  if (td) { fn(td); return; }
  selectSingleCell(ri, ci);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (isEditing()) { return; }
    const anchor = state.selectionAnchor;
    if (!anchor || anchor.ri !== ri || anchor.ci !== ci) { return; }
    const later = findDataCell(ri, ci);
    if (later) { fn(later); }
  }));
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
  refs.gridContainer.tabIndex = 0;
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
    if (_focusOnOtherControl(refs.gridContainer)) { return; }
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
      const next = stepCellCoord(
        anchor, 0, ev.shiftKey ? -1 : 1,
        state.renderedRowIdx, state.renderedColIdx, true,
      );
      // At the first/last cell there is nowhere to go: let Tab move the focus
      // out of the grid instead of swallowing it.
      if (!next || (next.ri === anchor.ri && next.ci === anchor.ci)) { return; }
      ev.preventDefault();
      selectSingleCell(next.ri, next.ci);
      return;
    }

    if (ev.key === 'F2') {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) { return; }
      ev.preventDefault();
      _withDataCell(anchor.ri, anchor.ci, (td) => startEdit(td, { caretAtEnd: true }));
      return;
    }

    if (ev.key === 'Enter') {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) { return; }
      ev.preventDefault();
      _moveFrom(anchor.ri, anchor.ci, ev.shiftKey ? -1 : 1, 0, false);
      return;
    }

    const typed = {
      key: ev.key, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, altKey: ev.altKey,
      isComposing: ev.isComposing, altGraph: ev.getModifierState?.('AltGraph') ?? false,
    };
    if (isTypeToEditKey(typed)) {
      ev.preventDefault();
      // Collapse any multi-cell selection to the anchor cell before editing, matching Excel.
      if (state.selection.size > 1) { selectSingleCell(anchor.ri, anchor.ci); }
      _withDataCell(anchor.ri, anchor.ci, (td) => startEdit(td, { initialText: ev.key }));
    }
  });
}
