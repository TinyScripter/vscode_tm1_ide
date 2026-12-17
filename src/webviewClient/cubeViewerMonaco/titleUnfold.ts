/**
 * "Unfold titles": the button in the title zone opens a popover that moves the
 * remaining context dimensions onto rows or columns in one step, with their
 * current selection, the N elements under it, or all N elements. One undo step
 * puts the layout back.
 *
 * Logic (selections, size estimate, new axes) lives in `titleUnfoldPure.ts`;
 * this module is the DOM and the messages around it.
 */

import { state } from './state';
import type { DimSelection } from './protocol';
import { getRefs, isToggleOn, setToggleOn, showLoading } from './dom';
import { vscode } from './vscodeApi';
import { fmt, getL10n } from '../_shared/l10n';
import { rebuildZones } from './axis';
import { requestRefresh } from './refreshBridge';
import { effectiveInlineMdx, setInlineMdx } from './mdxBuild';
import { nextReqId } from './reqGuard';
import { _dispElem } from './gridLabels';
import { splitHierKey } from '../../utils/hierKeyPure';
import {
  computeUnfoldAxes, estimateUnfold, localCount, unfoldSelectionFor,
  UNFOLD_SUPPRESS_REQUIRED_ABOVE,
  type UnfoldMode, type UnfoldTarget,
} from './titleUnfoldPure';

const L = getL10n();

/** Last choices, kept for the session: the next open starts from them. */
let _target: UnfoldTarget = 'rows';
let _mode: UnfoldMode = 'selection';

/** Member counts the server returned, by set expression — for this popover. */
let _countCache = new Map<string, number | null>();
/** Sets already asked for: a re-render while the answer travels asks no second time. */
let _countAsked = new Set<string>();
let _countReq = 0;

/** The open popover, or `null`. */
let _pop: { el: HTMLElement; close: () => void; render: () => void } | null = null;

/** What the undo needs to put back (taken right before the move). */
interface UndoState {
  rowDims: string[];
  colDims: string[];
  titleDims: string[];
  titleAssignments: Record<string, string>;
  dimSelections: Record<string, DimSelection>;
  existingViewName: string | null;
  existingViewIsPrivate: boolean;
  titleOverride: boolean;
  lastInlineMdx: string | null;
  suppressRows: boolean;
  suppressCols: boolean;
}
let _undo: UndoState | null = null;

function _fmtN(n: number): string {
  return n.toLocaleString(state.numFmt.comma ? 'de-DE' : 'en-US');
}

/** Current size of the grid: row tuples and column tuples. */
function _gridSize(): { rows: number | null; cols: number | null } {
  const m = state.lastMatrix;
  if (!m) { return { rows: null, cols: null }; }
  const rows = m.totalRows ?? m.rowTuples?.length ?? m.rowElements.length;
  const cols = m.numCols ?? m.colTuples?.length ?? m.colElements.length;
  return { rows, cols };
}

/** The member a title dimension currently shows (the dropdown, else state). */
function _titleMember(dim: string): string | undefined {
  const sel = getRefs().zoneTitles.querySelector<HTMLSelectElement>(
    `.title-elem-sel[data-dim="${CSS.escape(dim)}"]`);
  return sel?.value || state.titleAssignments[dim] || undefined;
}

/** Display text for a title dimension's current selection. */
function _currentLabel(dim: string): string {
  const cur = state.dimSelections[dim];
  if (cur?.kind === 'elements' && cur.names.length > 1) { return fmt(L, 'unfoldElementsN', cur.names.length); }
  const member = _titleMember(dim);
  return member ? _dispElem(dim, member) : L.unfoldNoElement;
}

function _dimLabel(key: string): string {
  const { dim, hier } = splitHierKey(key);
  return hier === (state.defaultHiers[dim] ?? dim) ? dim : `${dim} · ${hier}`;
}

function _selectionFor(dim: string, mode: UnfoldMode): DimSelection | null {
  return unfoldSelectionFor(dim, mode, state.dimSelections[dim], _titleMember(dim));
}

/** Count known locally or already fetched; `undefined` = still to ask. */
function _countOf(sel: DimSelection): number | null | undefined {
  const local = localCount(sel);
  if (local !== null) { return local; }
  return sel.kind === 'expression' ? _countCache.get(sel.expression) : null;
}

/** Ask the host for every set count the popover still lacks. */
function _requestMissingCounts(sels: Array<DimSelection | null>): void {
  const sets: Record<string, string> = {};
  for (const s of sels) {
    if (s?.kind === 'expression' && !_countAsked.has(s.expression)) {
      sets[s.expression] = s.expression;
      _countAsked.add(s.expression);
    }
  }
  if (Object.keys(sets).length === 0) { return; }
  _countReq += 1;
  vscode.postMessage({ type: 'countSets', sets, reqId: _countReq });
}

/** Host reply to `countSets`. An older reply still holds valid counts, so
 *  there is no request guard; only a closed popover ignores it. */
export function onSetCounts(counts: Record<string, number | null>): void {
  if (!_pop) { return; }
  for (const [k, v] of Object.entries(counts)) { _countCache.set(k, v); }
  _pop.render();
}

function _radio(name: string, value: string, label: string, checked: boolean, onPick: () => void): HTMLLabelElement {
  const lbl = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = name;
  input.value = value;
  input.checked = checked;
  input.addEventListener('change', () => { if (input.checked) { onPick(); } });
  lbl.appendChild(input);
  lbl.appendChild(document.createTextNode(` ${label}`));
  return lbl;
}

function _openPopover(anchor: HTMLElement): void {
  _pop?.close();
  _countCache = new Map();
  _countAsked = new Set();
  const dims = [...state.titleDims];
  if (dims.length === 0) { return; }
  const excluded = new Set<string>();
  const r = getRefs();
  const suppressToggle = (): HTMLButtonElement => (_target === 'rows' ? r.chkSuppRows : r.chkSuppCols);
  // Suppression: on by default where N elements multiply the axis, or when
  // the toggle already is. The user's own click sticks until target or mode
  // changes, which brings the default back.
  let suppressChoice: boolean | null = null;

  const el = document.createElement('div');
  el.className = 'unfold-pop';
  el.setAttribute('role', 'dialog');
  // Keeps the grid's keyboard handling (gridKeyboard.ts) out while it is open.
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', L.unfoldHeading);

  const close = (): void => {
    el.remove();
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    _pop = null;
  };
  const onOutside = (e: MouseEvent): void => {
    if (!el.contains(e.target as Node) && e.target !== anchor && !anchor.contains(e.target as Node)) { close(); }
  };
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };

  const render = (): void => {
    el.replaceChildren();
    const h = document.createElement('h3');
    h.textContent = L.unfoldHeading;
    el.appendChild(h);

    const targetRow = document.createElement('div');
    targetRow.className = 'unfold-row unfold-radios';
    const tl = document.createElement('span');
    tl.className = 'unfold-key';
    tl.textContent = L.unfoldTarget;
    targetRow.appendChild(tl);
    targetRow.appendChild(_radio('unfold-target', 'rows', L.rows, _target === 'rows', () => { _target = 'rows'; suppressChoice = null; render(); }));
    targetRow.appendChild(_radio('unfold-target', 'cols', L.cols, _target === 'cols', () => { _target = 'cols'; suppressChoice = null; render(); }));
    el.appendChild(targetRow);

    const modeRow = document.createElement('div');
    modeRow.className = 'unfold-row unfold-radios unfold-modes';
    const ml = document.createElement('span');
    ml.className = 'unfold-key';
    ml.textContent = L.unfoldElements;
    modeRow.appendChild(ml);
    const modes: Array<[UnfoldMode, string]> = [
      ['selection', L.unfoldModeSelection],
      ['leavesUnder', L.unfoldModeLeavesUnder],
      ['allLeaves', L.unfoldModeAllLeaves],
    ];
    const modeList = document.createElement('div');
    modeList.className = 'unfold-mode-list';
    for (const [m, label] of modes) {
      modeList.appendChild(_radio('unfold-mode', m, label, _mode === m, () => { _mode = m; suppressChoice = null; render(); }));
    }
    modeRow.appendChild(modeList);
    el.appendChild(modeRow);

    // Per dimension: include?, current selection, member count on the axis.
    const sels = dims.map((d) => _selectionFor(d, _mode));
    _requestMissingCounts(sels.filter((s, i) => !excluded.has(dims[i]) && s !== null));
    const table = document.createElement('div');
    table.className = 'unfold-dims';
    const counts: Array<number | null> = [];
    let pending = false;
    let chosen = 0;
    dims.forEach((d, i) => {
      const sel = sels[i];
      const row = document.createElement('label');
      row.className = 'unfold-dim';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = sel !== null && !excluded.has(d);
      cb.disabled = sel === null;
      cb.addEventListener('change', () => {
        if (cb.checked) { excluded.delete(d); } else { excluded.add(d); }
        render();
      });
      const name = document.createElement('span');
      name.className = 'unfold-dim-name';
      name.textContent = _dimLabel(d);
      name.title = d;
      const cur = document.createElement('span');
      cur.className = 'unfold-dim-cur';
      cur.textContent = _currentLabel(d);
      const cnt = document.createElement('span');
      cnt.className = 'unfold-dim-count';
      if (!cb.checked || sel === null) {
        cnt.textContent = L.unfoldStaysTitle;
        row.classList.add('unfold-off');
      } else {
        chosen += 1;
        const n = _countOf(sel);
        if (n === undefined) { pending = true; cnt.textContent = L.unfoldCounting; counts.push(null); }
        else if (n === null) { cnt.textContent = '?'; counts.push(null); }
        else { cnt.textContent = `→ ${_fmtN(n)}`; counts.push(n); }
      }
      row.append(cb, name, cur, cnt);
      table.appendChild(row);
    });
    el.appendChild(table);

    // Size after the move, and whether it may run at all.
    const size = _gridSize();
    const toggleOn = isToggleOn(suppressToggle());
    const suppressDefault = toggleOn || _mode !== 'selection';
    let suppress = suppressChoice ?? suppressDefault;
    let est = estimateUnfold(size.rows, size.cols, _target, counts, suppress);
    const forced = est.verdict === 'needsSuppression';
    if (forced) {
      suppress = true;
      est = estimateUnfold(size.rows, size.cols, _target, counts, true);
    }

    const estEl = document.createElement('div');
    estEl.className = 'unfold-estimate';
    if (pending) { estEl.textContent = L.unfoldCounting; }
    else if (est.rows !== null && est.cols !== null) {
      estEl.textContent = fmt(L, 'unfoldEstimate', _fmtN(est.rows), _fmtN(est.cols));
    } else { estEl.textContent = L.unfoldEstimateUnknown; }
    el.appendChild(estEl);

    const supRow = document.createElement('label');
    supRow.className = 'unfold-row unfold-suppress';
    const sup = document.createElement('input');
    sup.type = 'checkbox';
    sup.checked = suppress;
    sup.disabled = forced;
    sup.addEventListener('change', () => { suppressChoice = sup.checked; render(); });
    supRow.appendChild(sup);
    supRow.appendChild(document.createTextNode(` ${_target === 'rows' ? L.suppressRowsTitle : L.suppressColsTitle}`));
    el.appendChild(supRow);

    const note = document.createElement('div');
    note.className = 'unfold-note';
    if (est.verdict === 'tooLarge' && est.cells !== null) {
      note.classList.add('unfold-block');
      note.textContent = fmt(L, 'unfoldTooLarge', _fmtN(est.cells));
    } else if (forced) {
      note.textContent = fmt(L, 'unfoldNeedsSuppression', _fmtN(UNFOLD_SUPPRESS_REQUIRED_ABOVE));
    } else if (chosen === 0) {
      note.textContent = L.unfoldNothing;
    }
    if (note.textContent) { el.appendChild(note); }

    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = L.cancel;
    cancel.addEventListener('click', close);
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'primary';
    apply.textContent = L.unfoldApply;
    apply.disabled = chosen === 0 || pending || est.verdict === 'tooLarge';
    apply.addEventListener('click', () => {
      const picked: Record<string, DimSelection> = {};
      dims.forEach((d, i) => { const s = sels[i]; if (s && !excluded.has(d)) { picked[d] = s; } });
      close();
      _apply(picked, suppress);
    });
    actions.append(cancel, apply);
    el.appendChild(actions);
  };

  _pop = { el, close, render };
  render();
  document.body.appendChild(el);
  const a = anchor.getBoundingClientRect();
  el.style.left = `${Math.max(6, Math.min(a.left, window.innerWidth - el.offsetWidth - 6))}px`;
  el.style.top = `${Math.max(6, Math.min(a.bottom + 4, window.innerHeight - el.offsetHeight - 6))}px`;
  document.addEventListener('mousedown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  el.querySelector<HTMLInputElement>('input:checked')?.focus();
}

/** Move `picked` (title key → axis selection) onto the chosen axis. */
function _apply(picked: Record<string, DimSelection>, suppress: boolean): void {
  const dims = Object.keys(picked);
  if (dims.length === 0) { return; }
  const r = getRefs();
  // Flush a pending local narrowing into `lastInlineMdx` first: the undo of an
  // MDX view runs exactly that statement again.
  effectiveInlineMdx();
  _undo = JSON.parse(JSON.stringify({
    rowDims: state.rowDims, colDims: state.colDims, titleDims: state.titleDims,
    titleAssignments: { ...state.titleAssignments, ...Object.fromEntries(dims.map((d) => [d, _titleMember(d) ?? ''])) },
    dimSelections: state.dimSelections,
    existingViewName: state.existingViewName, existingViewIsPrivate: state.existingViewIsPrivate,
    titleOverride: state.titleOverride,
    lastInlineMdx: state.lastInlineMdx,
    suppressRows: isToggleOn(r.chkSuppRows), suppressCols: isToggleOn(r.chkSuppCols),
  })) as UndoState;

  // The host refresh reads the selections from its own map, so they go there
  // too — in one message, without a refresh per dimension.
  for (const d of dims) { state.dimSelections[d] = picked[d]; }
  vscode.postMessage({ type: 'applyDimSelections', selections: picked, snapshot: true });

  const axes = computeUnfoldAxes(
    { rowDims: state.rowDims, colDims: state.colDims, titleDims: state.titleDims }, dims, _target);
  state.rowDims = axes.rowDims;
  state.colDims = axes.colDims;
  state.titleDims = axes.titleDims;
  // Like every pivot: the layout is no longer that of the saved view.
  state.existingViewName = null;
  state.existingViewIsPrivate = false;
  if (state.isMdxView) { state._mdxAxisDirty = true; }
  if (suppress) { setToggleOn(_target === 'rows' ? r.chkSuppRows : r.chkSuppCols, true); }
  rebuildZones();
  _syncUndoButton();
  requestRefresh();
}

/** Put the layout back as it was before the last unfold. */
function _undoUnfold(): void {
  const u = _undo;
  if (!u) { return; }
  _undo = null;
  _pop?.close();
  vscode.postMessage({ type: 'restoreDimSelections' });
  const r = getRefs();
  state.rowDims = u.rowDims;
  state.colDims = u.colDims;
  state.titleDims = u.titleDims;
  state.titleAssignments = u.titleAssignments;
  state.dimSelections = u.dimSelections;
  state.existingViewName = u.existingViewName;
  state.existingViewIsPrivate = u.existingViewIsPrivate;
  state.titleOverride = u.titleOverride;
  setToggleOn(r.chkSuppRows, u.suppressRows);
  setToggleOn(r.chkSuppCols, u.suppressCols);
  state._mdxAxisDirty = false;
  rebuildZones();
  _syncUndoButton();
  if (state.isMdxView && u.lastInlineMdx) {
    // The statement from before the unfold, slicer included. Rebuilding it from
    // the layout would read the axes of the grid now on screen.
    setInlineMdx(u.lastInlineMdx);
    state.headerSelection = {};
    state.headerSelectionAnchor = null;
    showLoading(true);
    vscode.postMessage({ type: 'runInlineMdx', mdx: u.lastInlineMdx, reqId: nextReqId(state) });
    return;
  }
  requestRefresh();
}

function _syncUndoButton(): void {
  const b = document.getElementById('btn-unfold-undo');
  if (b) { b.hidden = !_undo; }
}

/** A view was opened or switched: the undo would bring back a foreign layout. */
export function discardUnfoldUndo(): void {
  _undo = null;
  _pop?.close();
  _syncUndoButton();
}

export function wireTitleUnfold(): void {
  const btn = document.getElementById('btn-unfold-titles');
  btn?.addEventListener('click', () => {
    if (_pop) { _pop.close(); return; }
    _openPopover(btn);
  });
  document.getElementById('btn-unfold-undo')?.addEventListener('click', _undoUnfold);
}
