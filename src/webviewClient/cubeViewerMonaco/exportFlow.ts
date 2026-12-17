/**
 * CSV export of the grid, including "load all rows, then export" for a paged
 * view (E2E w-perf-F1: the export used to cut off silently at the loaded
 * pages). The chain state lives here, not in the shared `state`: only the
 * message handler's page/reset hooks need to reach it.
 */
import { state } from './state';
import { vscode } from './vscodeApi';
import { buildCsv } from './csv';
import { CELL_PAGE_ROWS_CLIENT } from './pageMerge';

let loadAllThenExport = false;

/** CSV of what the grid holds; a partly loaded view sends its counts, and the host asks first. */
export function exportCsv(): void {
  if (!state.lastMatrix) return;
  const partial = state.paged && state._loadedRowMax < state.totalRows;
  vscode.postMessage({
    type: 'exportCsv',
    csv: buildCsv(state.lastMatrix),
    cubeName: state.cubeName,
    ...(partial ? { loadedRows: state._loadedRowMax, totalRows: state.totalRows } : {}),
  });
}

/** The user chose "Load all rows". A page already in flight continues the chain when it arrives. */
export function startExportLoad(): void {
  loadAllThenExport = true;
  if (!state._cellPagePending) { nextPageOrExport(); }
}

/** After a merged page: fetch the next one, or export. A page without new rows ends the chain (no endless loop). */
export function onPageMergedForExport(loadedBefore: number): void {
  if (!loadAllThenExport) return;
  if (state._loadedRowMax > loadedBefore) { nextPageOrExport(); } else { loadAllThenExport = false; exportCsv(); }
}

/** A new matrix, a stale page or an error ends the chain: its rows would be another view's. */
export function cancelExportLoad(): void { loadAllThenExport = false; }

function nextPageOrExport(): void {
  if (state._loadedRowMax < state.totalRows) {
    state._cellPagePending = true;
    vscode.postMessage({
      type: 'fetchCellPage', startRow: state._loadedRowMax, rowCount: CELL_PAGE_ROWS_CLIENT,
      cellsetId: state.cellsetId ?? undefined,
    });
    return;
  }
  loadAllThenExport = false;
  exportCsv();
}
