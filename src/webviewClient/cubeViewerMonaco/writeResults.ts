// src/webviewClient/cubeViewerMonaco/writeResults.ts
// The host's answers to a cell write, spread or paste: mark cells, push undo,
// close an open editor before re-rendering. Split out of messaging.ts, which
// keeps the message switch and the refresh.
import { getL10n, fmt } from '../_shared/l10n';
import { state } from './state';
import type { HostToWebview } from './protocol';
import { showToast, refreshTdClassByValue } from './dom';
import { undoStack } from './pureBridge';
import { renderGrid } from './grid';
import { cancelEdit, closeEditorForRerender, reopenAfterRerender } from './editor';
import { lastBulkKind } from './bulkWrite';

const L = getL10n();

export function _onCellEditResult(msg: Extract<HostToWebview, { type: 'cellEditResult' }>): void {
  const td = document.querySelector<HTMLTableCellElement>(
    `td[data-ri="${msg.ri}"][data-ci="${msg.ci}"]`,
  );
  if (!td) return;
  // Stale-grid guard: no pending metadata ⇒ render happened between dispatch + reply.
  if (td.dataset.pendingOld === undefined) return;
  const oldText = td.dataset.pendingOld!;
  const newText = td.dataset.pendingNew!;
  let coords: string[] = [];
  if (td.dataset.pendingCoords) {
    try { coords = JSON.parse(td.dataset.pendingCoords); }
    catch { coords = []; } // corrupt DOM data — degrade instead of crashing the webview
  }
  delete td.dataset.pendingOld;
  delete td.dataset.pendingNew;
  delete td.dataset.pendingCoords;
  td.className = td.className.replace(/\bcell-pending\b/g, '').trim();

  if (msg.ok) {
    // A write that TM1 accepted on a consolidation was a server-side spread
    // (e.g. "P6", which the client parser does not route). It cannot be undone
    // by writing the old value back (CubeCellWriteStatusElementIsConsolidated),
    // and older entries no longer match the leaves - drop the whole stack.
    if (state.lastMatrix?.cellFlags?.[`${msg.ri},${msg.ci}`]?.c === 1) {
      undoStack.clear();
      refreshTdClassByValue(td, newText);
      return;
    }
    undoStack.push({
      coordinates: coords, oldValue: oldText || '', newValue: newText || '',
      ri: msg.ri, ci: msg.ci,
    });
    refreshTdClassByValue(td, newText);
    return;
  }

  // Rollback
  td.textContent = oldText || '';
  refreshTdClassByValue(td, oldText || '');
  const errKind = msg.error?.kind;
  if (errKind === 'security') {
    td.classList.add('cell-security');
    showToast(fmt(L, 'cellWriteProtected', msg.error?.message ?? L.noPermission), 'error');
  } else if (errKind === 'auth') {
    showToast(L.sessionExpired, 'error');
  } else {
    td.classList.add('cell-error');
    td.title = msg.error?.message ?? L.error;
    setTimeout(() => { td.classList.remove('cell-error'); td.title = ''; }, 2000);
    showToast(fmt(L, 'errorPrefix', msg.error?.message ?? L.unknown), 'error');
  }
}

const SPREAD_KIND_LABELS: Record<string, string> = {
  'spread-failed': L.spreadFailed,
  'validation':    L.invalid,
  'security':      L.noWriteRight,
  'auth':          L.sessionExpired,
  'not-found':     L.endpointUnavailable,
  'server':        L.serverError,
  'network':       L.networkError,
};

export function _onSpreadResult(msg: Extract<HostToWebview, { type: 'spreadResult' }>): void {
  if (msg.ok) {
    showToast(L.spreadOk, 'success');
    return;
  }
  const kind = msg.error?.kind ?? '';
  const label = SPREAD_KIND_LABELS[kind] ?? L.error;
  const text = msg.error?.message ?? L.unknownError;
  showToast(`${label}: ${text}`, 'error');
}

export function _onSpreadBulkResult(msg: Extract<HostToWebview, { type: 'spreadBulkResult' }>): void {
  if (msg.ok) {
    showToast(fmt(L, 'spreadOkCount', msg.okCount), 'success');
    return;
  }
  const e = msg.firstError;
  const label = SPREAD_KIND_LABELS[e?.error?.kind ?? ''] ?? L.error;
  const text = e?.error?.message ?? L.unknownError;
  showToast(
    fmt(L, 'spreadBulkError', label, msg.okCount + 1, msg.totalCount, text)
    + (msg.okCount > 0 ? fmt(L, 'alreadyApplied', msg.okCount) : ''),
    'error',
  );
}

/**
 * Cleans up every cell marked pending by `paste.ts`: delete the pending data
 * attributes, strip `cell-pending` - the same class-strip technique as
 * `_onCellEditResult`, so that both agree. Only write the old text back if
 * `restoreText` is set.
 *
 * Two SEPARATE operations under one flag, deliberately no longer one (Task 8
 * review, fix wave 2026-08-12, defect 4): clearing the markers must run on EVERY
 * balance arrival - success and failure alike - otherwise
 * `data-paste-pending`/`cell-pending` stay stuck on the cells of a successful
 * paste whose refresh fails afterwards (network, deleted view, ...). The
 * selector is global (`[data-paste-pending]`), so a LATER, failed paste sweeps up
 * these corpses and, via rollback, writes the OLD values of the FIRST paste over
 * the server values that have meanwhile become real. Writing the text back, on
 * the other hand, belongs exclusively to the failure case - on success the
 * optimistically set values stay in place until the refresh either overwrites
 * them with the real view (which re-renders the whole table, so the markers are
 * gone anyway) or does not - in which case the grid at least shows what the
 * server has.
 *
 * Deliberately selects `[data-paste-pending]` instead of the class
 * `cell-pending`: single-cell edits (`commitEdit`, editor.ts, including its undo
 * path) use the same class AND the same `pendingOld` key for their own,
 * concurrently running cell. A sweep over `cell-pending` would therefore also
 * collect a foreign, still-open single-edit reply - its `pendingOld` disappears,
 * `_onCellEditResult` finds nothing on arrival (stale-grid guard) and the edit
 * fizzles silently: no undo entry on success, no error toast on failure. The
 * dedicated marker keeps both feature paths apart.
 */
/**
 * Before EVERY re-render that could replace an open `<td>` together with its
 * `<input>`, close the cell editor (without writing) - otherwise `activeEditor`
 * stays non-null, because Chromium fires NO `blur` for a focused element that is
 * removed from the DOM, and `startEdit`'s `if (activeEditor) return` jams cell
 * editing for the rest of the session (defect 2, review fix wave 2026-08-12).
 * Five call sites need exactly the same behavior at the same position (after
 * every staleness check, before redrawing) - bundled here so they do not drift
 * apart: the original `cellData` path (defect 3, first wave) as well as
 * `cellPage` (scroll-triggered loading - no user blur, because no focused
 * element is being left), `dimAliasValues` and `setDimAlias` (triggered by the
 * host, not by the click that would have focused the selection) and
 * `axisChildren` (the resumed collapse click whose resume callback redraws - no
 * blur, because the collapse triangle is not the focused element).
 */
export function _cancelEditorBeforeRerender(): void {
  cancelEdit();
}

/** Same layout redrawn (alias change): the open editor stays on its cell. */
export function rerenderKeepingEditor(): void {
  const kept = closeEditorForRerender();
  if (state.lastMatrix) { renderGrid(state.lastMatrix); }
  reopenAfterRerender(kept);
}

function _clearPendingPasteMarkers(restoreText: boolean): void {
  document.querySelectorAll<HTMLTableCellElement>('td[data-paste-pending]').forEach((td) => {
    if (restoreText && td.dataset.pendingOld !== undefined) { td.textContent = td.dataset.pendingOld; }
    delete td.dataset.pastePending;
    delete td.dataset.pendingOld;
    delete td.dataset.pendingNew;
    delete td.dataset.pendingCoords;
    td.className = td.className.replace(/\bcell-pending\b/g, '').trim();
    // Success: the new value stays (see above), but the cell class (e.g.
    // `cell-zero`) was never updated during the optimistic write - without this
    // call a cell pasted to e.g. `0` keeps showing its old numeric coloring until
    // the next refresh (defect 4, review fix wave 2026-08-12).
    if (!restoreText) { refreshTdClassByValue(td, td.textContent ?? ''); }
  });
}

export function _onCellEditBulkResult(msg: Extract<HostToWebview, { type: 'cellEditBulkResult' }>): void {
  if (msg.ok) {
    // The host only tallies writes and does not know the reason - the sender
    // (`bulkWrite.ts`) remembers it, so that "cleared" is not reported as
    // "written".
    showToast(fmt(L, lastBulkKind() === 'clear' ? 'clearOk' : 'pasteOk', msg.okCount), 'success');
    // Success: markers gone, text stays (the new value is the right one).
    _clearPendingPasteMarkers(false);
    return;
  }
  // Failure: markers gone AND old text restored.
  _clearPendingPasteMarkers(true);
  const e = msg.firstError;
  const label = SPREAD_KIND_LABELS[e?.error?.kind ?? ''] ?? L.error;
  showToast(
    fmt(L, 'spreadBulkError', label, msg.okCount + 1, msg.totalCount, e?.error?.message ?? L.unknownError)
    + (msg.okCount > 0 ? fmt(L, 'alreadyApplied', msg.okCount) : ''),
    'error',
  );
}
