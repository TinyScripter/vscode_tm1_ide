/**
 * Column widths for the cube grid: width helpers shared by the header and
 * row renderers, plus the delegated drag-to-resize handler.
 */

import { state } from './state';
import { getRefs } from './dom';

// ── Manual column resize ────────────────────────────────────────────────────
// Drag a column header's right-edge handle (.col-resizer) to set that column's
// width. Width is forced via width+min+max (so the column can also shrink) plus
// overflow/ellipsis. Client-only display state (state.colWidths / rowHdrWidth);
// never persisted into the saved TM1 view. The mousedown listener is delegated
// on the stable gridContainer (the <table> is rebuilt on every render), wired
// once via _resizeWired.
const MIN_COL_W = 48;
const MIN_ROWHDR_W = 80;
let _resizeWired = false;

export function _applyColW(cell: HTMLElement, w: number): void {
  cell.style.width = `${w}px`;
  cell.style.minWidth = `${w}px`;
  cell.style.maxWidth = `${w}px`;
  cell.style.overflow = 'hidden';
  cell.style.textOverflow = 'ellipsis';
}

function _applyWidthToColumn(container: HTMLElement, key: string, w: number): void {
  if (key === '__rowhdr__') {
    container.querySelectorAll<HTMLElement>('th.row-header-corner, td.row-label')
      .forEach((c) => _applyColW(c, w));
    return;
  }
  container.querySelectorAll<HTMLElement>('th[data-col-key], td[data-col-key]')
    .forEach((c) => { if (c.dataset.colKey === key) { _applyColW(c, w); } });
}

// ── Multi-dim row-header columns: per-column width + cumulative sticky left ──
// Each row-dim column can be resized independently; the sticky `left` of every
// column is the sum of preceding column widths (not a fixed ROW_HDR_W), so
// widening one column pushes the rest right. Helpers are module-level so the
// (closure-free) resize handler can recompute layout from state.renderedRowDims.
const DEFAULT_ROWDIM_W = 140;
// Columns nobody resized by hand share what is left of this fraction of the
// panel, down to MIN_AUTO_ROWDIM_W - so many row dimensions shrink instead of
// covering the data area. A hand-set width always wins.
const ROWDIM_BUDGET = 0.6;
const MIN_AUTO_ROWDIM_W = 60;
let _autoRowDimW = DEFAULT_ROWDIM_W;
/** Recomputes the automatic row-dim width; true when it changed. */
export function fitRowDims(container: HTMLElement): boolean {
  const panelW = container.clientWidth;
  if (!panelW) { return false; } // hidden before the first render: keep the last value
  let fixed = 0;
  let open = 0;
  for (const d of state.renderedRowDims) {
    const w = state.rowDimWidths[d];
    if (w) { fixed += w; } else { open++; }
  }
  const fit = open ? Math.floor((panelW * ROWDIM_BUDGET - fixed) / open) : DEFAULT_ROWDIM_W;
  const next = Math.max(MIN_AUTO_ROWDIM_W, Math.min(DEFAULT_ROWDIM_W, fit));
  const changed = next !== _autoRowDimW;
  _autoRowDimW = next;
  return changed;
}
export function _rowDimWidth(di: number): number {
  const d = state.renderedRowDims[di];
  return (d && state.rowDimWidths[d]) || _autoRowDimW;
}
export function _rowDimLeft(di: number): number {
  let l = 0;
  for (let k = 0; k < di; k++) { l += _rowDimWidth(k); }
  return l;
}
function _applyRowDimLayout(container: HTMLElement): void {
  const n = state.renderedRowDims.length;
  for (let di = 0; di < n; di++) {
    const w = _rowDimWidth(di);
    const left = _rowDimLeft(di);
    container.querySelectorAll<HTMLElement>(`[data-rowdim-idx="${di}"]`).forEach((c) => {
      _applyColW(c, w);
      c.style.left = `${left}px`;
    });
  }
}

// ── Row headers stop sticking when they would cover the data area ───────────
// Last resort behind fitRowDims: hand-set widths, or more row dimensions than
// fit even at the minimum width, can still be wider than the panel; sticky
// headers then pin the whole viewport and the data cells can never be
// scrolled into view. Below this much visible data width the headers scroll
// with the table instead (CSS: #grid-container.rows-unfrozen).
const MIN_DATA_VISIBLE = 160;
export function updateRowFreeze(container: HTMLElement): void {
  let w = 0;
  container.querySelectorAll<HTMLElement>('th.row-header-corner').forEach((c) => { w += c.offsetWidth; });
  container.classList.toggle('rows-unfrozen', w > container.clientWidth - MIN_DATA_VISIBLE);
}

/** Publishes the row-header width, so the axis bar's columns zone starts at the
 *  first data column (CSS: .axis-bar::before). */
export function syncRowsZoneWidth(container: HTMLElement): void {
  const firstDataTh = container.querySelector<HTMLElement>('thead tr:last-child th:not(.row-header-corner)');
  if (!firstDataTh || !container.clientWidth) { return; }
  const gridLeft = container.getBoundingClientRect().left;
  const dataLeft = firstDataTh.getBoundingClientRect().left;
  // The horizontal scroll position survives a rebuild and shifts the data
  // header left; without adding it back the zone collapses to its minimum.
  const rowsZoneW = Math.max(120, Math.round(dataLeft - gridLeft + container.scrollLeft));
  document.documentElement.style.setProperty('--cv-rows-zone-w', `${rowsZoneW}px`);
}

/** Re-fits the row-header columns of the table already on screen. */
function _relayoutRowHeaders(container: HTMLElement): void {
  if (fitRowDims(container)) { _applyRowDimLayout(container); }
  updateRowFreeze(container);
  syncRowsZoneWidth(container);
}

export function wireColumnResize(): void {
  if (_resizeWired) { return; }
  const container = getRefs().gridContainer as HTMLElement | undefined;
  if (!container) { return; }
  _resizeWired = true;
  // Panel width changes (split, sidebar) move the budget too. Absent in jsdom.
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => _relayoutRowHeaders(container)).observe(container);
  }

  // Capture-phase: a click that originated on a resizer must not reach the
  // table's header click handler (sort / collapse / header-select).
  container.addEventListener('click', (e: MouseEvent) => {
    if ((e.target as Element | null)?.closest?.('.col-resizer')) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, true);

  container.addEventListener('mousedown', (e: MouseEvent) => {
    const handle = (e.target as Element | null)?.closest?.<HTMLElement>('.col-resizer');
    if (!handle) { return; }
    e.preventDefault();
    e.stopPropagation();
    const key = handle.dataset.colKey || '';
    const isRowHdr = key === '__rowhdr__';
    const isRowDim = key.startsWith('__rowdim__');
    const rowDimIdx = isRowDim ? parseInt(key.slice('__rowdim__'.length), 10) : -1;
    const min = (isRowHdr || isRowDim) ? MIN_ROWHDR_W : MIN_COL_W;
    const headerCell = handle.parentElement as HTMLElement | null;
    const startW = headerCell ? headerCell.offsetWidth : min;
    const startX = e.clientX;
    document.body.style.userSelect = 'none';

    const onMove = (me: MouseEvent): void => {
      const w = Math.max(min, startW + (me.clientX - startX));
      if (isRowDim) {
        const dim = state.renderedRowDims[rowDimIdx];
        if (dim) { state.rowDimWidths[dim] = w; }
        _applyRowDimLayout(container); // recompute width+left for all row-dim cols
        return;
      }
      if (isRowHdr) { state.rowHdrWidth = w; } else { state.colWidths[key] = w; }
      _applyWidthToColumn(container, key, w);
    };
    const onUp = (): void => {
      // Not during the drag: re-fitting or unsticking mid-drag would move the handle away from the pointer.
      _relayoutRowHeaders(container);
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mouseup', onUp, true);
      document.body.style.userSelect = '';
    };
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('mouseup', onUp, true);
  });
}
