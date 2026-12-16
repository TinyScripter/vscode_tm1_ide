/**
 * Cell-Range-Selection state + mouse handlers.
 *
 * Excel-style:
 *  - mousedown on a data cell:    start selection (anchor + {cell}); drag extends rectangle
 *  - shift-click on data cell:    extend rectangle from anchor to clicked cell
 *  - ctrl/cmd-click on data cell: toggle that cell in the selection (anchor unchanged)
 *  - mousedown elsewhere / Esc:   clear selection
 *
 * Selection state lives in `state.selection` as a Set of `${ri},${ci}` keys.
 * Anchor is the cell from which shift-extension and drag-extension grow.
 *
 * Re-render: state.selection survives a renderGrid call (so the user can spread
 * after pivoting the suppression toggle); the message handler clears it on
 * cellData (full reload) since indices may have shifted.
 */

import { state } from './state';
import { getRefs } from './dom';
import { writeClipboard } from '../_shared/clipboardWrite';

export function key(ri: number, ci: number): string { return `${ri},${ci}`; }

export function isSelected(ri: number, ci: number): boolean {
  return state.selection?.has(key(ri, ci)) ?? false;
}

let _focusCell: { ri: number; ci: number } | null = null;

export function clearSelection(): void {
  if (!state.selection) state.selection = new Set();
  if (state.selection.size === 0 && !state.selectionAnchor && !_focusCell) return;
  state.selection.clear();
  state.selectionAnchor = null;
  _focusCell = null;
  updateSelectionReadout();
}

export function getSelectionFocus(): { ri: number; ci: number } | null {
  return _focusCell ?? state.selectionAnchor;
}

export function findDataCell(ri: number, ci: number): HTMLTableCellElement | null {
  const refs = getRefs();
  return refs.gridContainer.querySelector<HTMLTableCellElement>(
    `td[data-ri="${ri}"][data-ci="${ci}"]:not(.row-label)`,
  );
}

function _scrollCellIntoView(ri: number, ci: number): HTMLTableCellElement | null {
  const td = findDataCell(ri, ci);
  if (td) {
    td.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    return td;
  }
  const refs = getRefs();
  const rowPos = state.renderedRowIdx.indexOf(ri);
  if (rowPos >= 0) {
    const sample = refs.gridContainer.querySelector<HTMLTableRowElement>('tbody tr td[data-ri]');
    const rowH = sample?.parentElement?.offsetHeight || 28;
    const targetTop = Math.max(0, rowPos * rowH - Math.floor(refs.gridContainer.clientHeight / 2));
    refs.gridContainer.scrollTop = targetTop;
  }
  return findDataCell(ri, ci);
}

/** Move selection to a single data cell (Excel-style keyboard navigation). */
export function selectSingleCell(ri: number, ci: number, scroll = true): HTMLTableCellElement | null {
  state.selectionAnchor = { ri, ci };
  _focusCell = { ri, ci };
  _setRectangle(ri, ci, ri, ci);
  paintSelection();
  return scroll ? _scrollCellIntoView(ri, ci) : findDataCell(ri, ci);
}

/** Extend rectangular selection from `selectionAnchor` to `(ri, ci)` (Shift+Arrow). */
export function extendSelectionTo(ri: number, ci: number): void {
  const anchor = state.selectionAnchor;
  if (!anchor) { selectSingleCell(ri, ci); return; }
  _focusCell = { ri, ci };
  _setRectangle(anchor.ri, anchor.ci, ri, ci);
  paintSelection();
  _scrollCellIntoView(ri, ci);
}

function _setRectangle(r1: number, c1: number, r2: number, c2: number): void {
  if (!state.selection) state.selection = new Set();
  state.selection.clear();
  const rmin = Math.min(r1, r2), rmax = Math.max(r1, r2);
  const cmin = Math.min(c1, c2), cmax = Math.max(c1, c2);
  for (let r = rmin; r <= rmax; r++) {
    for (let c = cmin; c <= cmax; c++) state.selection.add(key(r, c));
  }
}

/** Apply current selection state to all rendered td.cell-selected classes. */
export function paintSelection(): void {
  const refs = getRefs();
  const tds = refs.gridContainer.querySelectorAll<HTMLTableCellElement>('td[data-ri][data-ci]');
  tds.forEach((td) => {
    if (td.classList.contains('row-label')) return;
    const ri = Number(td.dataset.ri);
    const ci = Number(td.dataset.ci);
    const selected = isSelected(ri, ci);
    const anchor = state.selectionAnchor;
    const isAnchor = !!(anchor && anchor.ri === ri && anchor.ci === ci);
    td.classList.toggle('cell-selected', selected);
    td.classList.toggle('cell-anchor', isAnchor && selected);
  });
  updateSelectionReadout();
}

function _fmtAgg(n: number): string {
  return n.toLocaleString(state.numFmt.comma ? 'de-DE' : undefined, { maximumFractionDigits: 6 });
}

/** Update the floating readout to reflect the current selection: a single cell
 * shows its full-precision value; multiple cells show count, sum and average
 * over the numeric cells. Hidden when nothing is selected. */
export function updateSelectionReadout(): void {
  const pop = document.getElementById('cell-value-pop');
  if (!pop) { return; }
  const sel = state.selection;
  if (!sel || sel.size === 0) { pop.textContent = ''; pop.classList.remove('show'); return; }

  const raw = state.lastMatrix?.rawValues ?? {};
  const disp = state.lastMatrix?.values ?? {};

  if (sel.size === 1) {
    const k = sel.values().next().value as string;
    const shown = raw[k] ?? disp[k] ?? '';
    if (shown === '') { pop.textContent = ''; pop.classList.remove('show'); return; }
    pop.textContent = shown;
    pop.classList.add('show');
    return;
  }

  let sum = 0, numCount = 0;
  for (const k of sel) {
    const rv = raw[k] ?? disp[k];
    if (rv === undefined || rv === '') { continue; }
    const n = Number(rv);
    if (Number.isFinite(n)) { sum += n; numCount++; }
  }
  const parts = [`${sel.size} cells`];
  if (numCount > 0) {
    parts.push(`Σ ${_fmtAgg(sum)}`);
    parts.push(`ø ${_fmtAgg(sum / numCount)}`);
  }
  pop.textContent = parts.join('     ');
  pop.classList.add('show');
}

/** Build a tab/newline TSV of the selection's raw values (Excel-pasteable).
 * Spans the bounding box; cells outside the selection are left blank. */
function _selectionToTsv(): string {
  const sel = state.selection;
  if (!sel || sel.size === 0) { return ''; }
  const raw = state.lastMatrix?.rawValues ?? {};
  const disp = state.lastMatrix?.values ?? {};
  let rmin = Infinity, rmax = -Infinity, cmin = Infinity, cmax = -Infinity;
  for (const k of sel) {
    const [r, c] = k.split(',').map(Number);
    if (r < rmin) { rmin = r; } if (r > rmax) { rmax = r; }
    if (c < cmin) { cmin = c; } if (c > cmax) { cmax = c; }
  }
  const lines: string[] = [];
  for (let r = rmin; r <= rmax; r++) {
    const cells: string[] = [];
    for (let c = cmin; c <= cmax; c++) {
      const k = key(r, c);
      cells.push(sel.has(k) ? _fmtCopyValue(raw[k] ?? disp[k] ?? '') : '');
    }
    lines.push(cells.join('\t'));
  }
  return lines.join('\n');
}

/** When `tm1.cubeViewer.copyDecimalComma` is on (for a German Excel while VS Code
 * runs English), copy numeric values with a comma decimal separator so Excel
 * parses them as numbers instead of text. Non-numeric strings pass through. */
function _fmtCopyValue(v: string): string {
  if (v === '') { return v; }
  if (state.numFmt.comma && /^-?\d+\.\d+$/.test(v)) { return v.replace('.', ','); }
  return v;
}

let _dragging = false;

function _isDataCell(td: HTMLTableCellElement | null | undefined): td is HTMLTableCellElement {
  return !!td
    && td.dataset.ri !== undefined
    && td.dataset.ci !== undefined
    && !td.classList.contains('row-label');
}

/**
 * Arrow-key move of the single-cell selection (E2E w-kbd-F2, 2026-12-12: the
 * grid was mouse-only). Walks the rendered DOM neighbours, so suppressed rows
 * and hidden columns are skipped the way the grid shows them. At the edge of
 * the virtualised body slice the next row is a spacer: scroll one row, let the
 * virtualiser render, then try once more.
 */
export function moveSelection(dr: number, dc: number, retried = false): void {
  const grid = getRefs().gridContainer;
  const a = state.selectionAnchor;
  const from = a ? grid.querySelector<HTMLTableCellElement>(`td[data-ri="${a.ri}"][data-ci="${a.ci}"]`) : null;
  let target: HTMLTableCellElement | null | undefined;
  if (!from) {
    // Nothing selected (or scrolled out of the slice): start at the first visible data cell.
    target = Array.from(grid.querySelectorAll<HTMLTableCellElement>('td[data-ri][data-ci]')).find(_isDataCell);
  } else if (dc !== 0) {
    let td: Element | null = from;
    do { td = dc > 0 ? td.nextElementSibling : td.previousElementSibling; } while (td && !_isDataCell(td as HTMLTableCellElement));
    target = td as HTMLTableCellElement | null;
  } else {
    const tr = dr > 0 ? from.parentElement?.nextElementSibling : from.parentElement?.previousElementSibling;
    target = tr?.querySelector<HTMLTableCellElement>(`td[data-ci="${from.dataset.ci}"]`);
    if (!_isDataCell(target) && tr && !retried) {
      grid.scrollTop += dr * from.offsetHeight;
      requestAnimationFrame(() => requestAnimationFrame(() => moveSelection(dr, dc, true)));
      return;
    }
  }
  if (!_isDataCell(target)) return;
  const ri = Number(target.dataset.ri), ci = Number(target.dataset.ci);
  state.selectionAnchor = { ri, ci };
  _setRectangle(ri, ci, ri, ci);
  paintSelection();
  // shortcut: 'nearest' can leave the cell under the sticky header or row labels; fix if users report it.
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** The data cell at the selection anchor, if it is rendered. */
export function anchorCell(): HTMLTableCellElement | null {
  const a = state.selectionAnchor;
  if (!a) return null;
  return getRefs().gridContainer.querySelector<HTMLTableCellElement>(`td[data-ri="${a.ri}"][data-ci="${a.ci}"]`);
}

export function wireSelection(): void {
  const refs = getRefs();

  refs.gridContainer.addEventListener('mousedown', (ev: MouseEvent) => {
    // Right-click handled by contextMenu; left-click only for selection.
    if (ev.button !== 0) return;
    const tgt = ev.target as Element | null;
    const td = tgt?.closest<HTMLTableCellElement>('td[data-ri][data-ci]');
    if (!_isDataCell(td)) return;
    const ri = Number(td.dataset.ri);
    const ci = Number(td.dataset.ci);

    if (ev.shiftKey && state.selectionAnchor) {
      _focusCell = { ri, ci };
      _setRectangle(state.selectionAnchor.ri, state.selectionAnchor.ci, ri, ci);
      paintSelection();
      ev.preventDefault();
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      if (!state.selection) state.selection = new Set();
      const k = key(ri, ci);
      if (state.selection.has(k)) state.selection.delete(k);
      else state.selection.add(k);
      // Anchor only set when none exists, to keep ctrl-add additive
      if (!state.selectionAnchor) state.selectionAnchor = { ri, ci };
      _focusCell = { ri, ci };
      paintSelection();
      ev.preventDefault();
      return;
    }
    // Plain click: anchor + single-cell, drag will extend
    // Drop focus from any previously clicked toolbar button so Enter/Space
    // act on the grid instead of re-triggering that button.
    const ae = document.activeElement as HTMLElement | null;
    if (ae?.tagName === 'BUTTON') { ae.blur?.(); }
    state.selectionAnchor = { ri, ci };
    _focusCell = { ri, ci };
    _setRectangle(ri, ci, ri, ci);
    _dragging = true;
    paintSelection();
    // Don't preventDefault — dblclick to start edit relies on default click flow
  });

  refs.gridContainer.addEventListener('mousemove', (ev: MouseEvent) => {
    if (!_dragging || !state.selectionAnchor) return;
    const tgt = ev.target as Element | null;
    const td = tgt?.closest<HTMLTableCellElement>('td[data-ri][data-ci]');
    if (!_isDataCell(td)) return;
    const ri = Number(td.dataset.ri);
    const ci = Number(td.dataset.ci);
    _focusCell = { ri, ci };
    _setRectangle(state.selectionAnchor.ri, state.selectionAnchor.ci, ri, ci);
    paintSelection();
  });

  // mouseup is window-level so a release outside the cell still ends drag
  window.addEventListener('mouseup', () => { _dragging = false; });

  // Esc clears selection (only when no editor / dropdown open)
  window.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    const ae = document.activeElement as HTMLElement | null;
    const tag = ae?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae?.isContentEditable) return;
    if (!state.selection || state.selection.size === 0) return;
    clearSelection();
    paintSelection();
  });

  // Ctrl/Cmd+C copies the selection's raw values as TSV (Excel-pasteable). A
  // keydown handler fires reliably even with user-select:none (which suppresses
  // the native formatted-text copy); the 'copy' event can be skipped when there
  // is no text selection.
  window.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (!(ev.ctrlKey || ev.metaKey) || (ev.key !== 'c' && ev.key !== 'C')) return;
    const ae = document.activeElement as HTMLElement | null;
    const tag = ae?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae?.isContentEditable) return;
    if (!state.selection || state.selection.size === 0) return;
    ev.preventDefault();
    const tsv = _selectionToTsv();
    if (tsv !== '') { void writeClipboard(tsv); }
  });

  // Click outside the grid clears selection (e.g., on toolbar / title zone)
  document.addEventListener('mousedown', (ev: MouseEvent) => {
    if (ev.button !== 0) return;
    const tgt = ev.target as Element | null;
    if (!tgt) return;
    if (refs.gridContainer.contains(tgt)) return;
    if (!state.selection || state.selection.size === 0) return;
    clearSelection();
    paintSelection();
  });
}
