// src/webviewClient/transactionLog/index.ts
// Bundle of the transaction log. Until 09-24 it was ~220 lines of
// inline script in the template literal of the host — without type checking and lint.
import { formatLogTimestamp } from '../../utils/logTimestamp';
import type { HostToWebview, TxBootstrap, TxRow, WebviewToHost } from './protocol';
import { escapeHtml } from '../htmlUtils';
import { getVsCodeApi, type VsCodeApi } from '../_shared/vscodeApi';
import { attachTitleCombo, mountTitleCombo, syncTitleCombo } from '../_shared/filterCombo';

type VsApi = VsCodeApi<WebviewToHost>;
const vscode = getVsCodeApi<WebviewToHost>();
// For the column drag script (webviews/columnResize.ts): the API can be acquired only once per webview.
(window as unknown as { tm1VsApi: VsApi }).tm1VsApi = vscode;

const { texts: TX, warnSpanHours: WARN_SPAN_HOURS } = (window as unknown as { __tx: TxBootstrap }).__tx;

let rows: TxRow[] = [];
let total = 0;
let findText = '';
/** Gewaehlte Zeilen als Index in rows — ein neues Laden leert die Auswahl. */
let selected = new Set<number>();
let undoing = false;

const esc = (s: unknown): string => escapeHtml(s ?? '');
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
function el<T extends HTMLElement = HTMLInputElement>(id: string): T {
  return document.getElementById(id) as T;
}

function query(): Extract<WebviewToHost, { type: 'load' }> {
  return {
    type: 'load',
    fromLocal: el('fromInput').value,
    toLocal: el('toInput').value,
    hours: Number(el('winSel').value) || 0,
    top: Number(el('topSel').value),
    cube: el('cubeInput').value,
    user: el('userInput').value,
    element: el('elemInput').value.trim(),
    includeControl: el('ctlChk').checked,
    positions: dimFilterSelects().map((s) => s.value),
  };
}

/** Local time in the format datetime-local expects: no seconds, no zone. */
function toLocalField(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
    + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/** Span in hours from the fields — only for the hint, the calculation happens in the host. */
function spanHours(): number {
  const from = el('fromInput').value ? new Date(el('fromInput').value) : null;
  const to = el('toInput').value ? new Date(el('toInput').value) : new Date();
  if (!from || isNaN(from.getTime()) || isNaN(to.getTime())) {
    return Number(el('winSel').value) || 24;
  }
  return Math.abs(to.getTime() - from.getTime()) / 3600000;
}

function updateNote(): void {
  const h = spanHours();
  const note = el('note');
  if (h > WARN_SPAN_HOURS) {
    note.className = 'warn';
    note.textContent = TX.wideSpan.replace('{0}', String(Math.round(h / 24))) + ' ' + TX.load;
  } else {
    note.className = '';
    note.textContent = TX.load;
  }
}

let loadSeq = 0;
const searchLabel = el('searchBtn').textContent ?? '';
let busyTimer: ReturnType<typeof setInterval> | undefined;
/** A read can run for minutes; the button and the status count the seconds so it shows. */
function setBusy(on: boolean): void {
  clearInterval(busyTimer);
  busyTimer = undefined;
  const btn = el('searchBtn') as HTMLButtonElement;
  btn.disabled = on;
  btn.textContent = searchLabel;
  if (!on) { return; }
  el('dot').className = 'dot busy';
  const t0 = Date.now();
  const tick = (): void => {
    const text = TX.loading + ' ' + Math.round((Date.now() - t0) / 1000) + ' s';
    btn.textContent = text;
    el('status').textContent = text;
  };
  tick();
  busyTimer = setInterval(tick, 1000);
}

function load(): void {
  // One read at a time: a second one would queue behind the first on the server.
  if (busyTimer !== undefined) { return; }
  setBusy(true);
  updateNote();
  // Sequential identifier: a slow older search must not overwrite the table of a
  // newer one — the table feeds the undo selection.
  vscode.postMessage({ ...query(), seq: ++loadSeq });
}

// The quick selection WRITES the two bounds instead of living next to them:
// two paths to the same window that can drift apart would be the
// bug. Whoever types afterwards overwrites the quick selection.
// Nothing here reads the log: only Search (or Enter) does. On a full log one
// read runs for minutes and cannot be cancelled, so opening the window or
// changing a field must not start one (Velowerk, 2026-12-12).
el('winSel').addEventListener('change', () => {
  const h = Number(el('winSel').value);
  if (!h) { return; }
  el('fromInput').value = toLocalField(new Date(Date.now() - h * 3600000));
  el('toInput').value = '';
  updateNote();
});
for (const id of ['fromInput', 'toInput']) { el(id).addEventListener('change', () => { el('winSel').value = ''; updateNote(); }); }
el('searchBtn').addEventListener('click', load);
el('elemInput').addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') { load(); } });
el('findInput').addEventListener('input', (e) => { findText = (e.target as HTMLInputElement).value.toLowerCase(); render(); });

function updateUndo(): void {
  const btn = el<HTMLButtonElement>('undoBtn');
  btn.disabled = undoing || selected.size === 0;
  btn.textContent = '↶ ' + TX.undo + (selected.size > 0 ? ' (' + selected.size + ')' : '');
}
el('tbody').addEventListener('change', (e) => {
  const box = e.target as HTMLInputElement;
  if (!box.classList.contains('sel')) { return; }
  const i = Number(box.dataset.row);
  if (box.checked) { selected.add(i); } else { selected.delete(i); }
  updateUndo();
});
el('allChk').addEventListener('change', (e) => {
  const on = (e.target as HTMLInputElement).checked;
  for (const box of Array.from(el('tbody').querySelectorAll<HTMLInputElement>('input.sel'))) {
    box.checked = on;
    const i = Number(box.dataset.row);
    if (on) { selected.add(i); } else { selected.delete(i); }
  }
  updateUndo();
});
el('undoBtn').addEventListener('click', () => {
  if (selected.size === 0) { return; }
  undoing = true;
  updateUndo();
  const entries = [...selected].map((i) => rows[i]).filter(Boolean).map((r) => ({
    TimeStamp: r.TimeStamp, Cube: r.Cube, Tuple: r.Tuple, OldValue: r.OldValue, NewValue: r.NewValue,
  }));
  vscode.postMessage({ type: 'undo', entries });
});

el('tbody').addEventListener('click', (e) => {
  const link = (e.target as HTMLElement).closest<HTMLElement>('.cubelink');
  if (!link) { return; }
  const r = rows[Number(link.dataset.row)];
  if (r) { vscode.postMessage({ type: 'openCell', cube: r.Cube || '', tuple: r.Tuple || [] }); }
});

let serverNames: { cubes: string[]; users: string[] } = { cubes: [], users: [] };
/** Picker options: the server's names plus those of the loaded rows (a deleted user's changes still name them). */
function fillList(selId: 'cubeInput' | 'userInput', values: (string | undefined)[]): void {
  const fromServer = selId === 'cubeInput' ? serverNames.cubes : serverNames.users;
  const sel = el(selId) as HTMLSelectElement;
  const current = sel.value;
  // The picked name stays an option, or a new load would silently clear the filter.
  const opts = [...new Set([...fromServer, ...values, current].filter(Boolean))].sort();
  sel.innerHTML = '<option value="">' + esc(TX.all) + '</option>'
    + opts.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('');
  sel.value = current;
  syncTitleCombo(sel);
}

function render(): void {
  const shown = rows.filter((r) => {
    if (!findText) { return true; }
    const hay = [r.Cube, r.User, (r.Tuple || []).join(' '), r.OldValue, r.NewValue, r.StatusMessage].join(' ').toLowerCase();
    return hay.includes(findText);
  });
  el('hint').textContent = rows.length === 0 ? TX.empty : '';
  const parts = [shown.length + '/' + rows.length + ' ' + TX.shown, total + ' ' + TX.inWindow];
  if (total > rows.length) { parts.push(TX.truncated); }
  el('status').textContent = parts.join(' · ');

  const rowIndex = new Map(rows.map((r, i) => [r, i]));
  el('tbody').innerHTML = shown.map((r) => {
    const idx = rowIndex.get(r)!;
    const oldN = num(r.OldValue);
    const newN = num(r.NewValue);
    const dirCls = oldN !== null && newN !== null && newN !== oldN ? (newN > oldN ? 'up' : 'down') : '';
    const numCls = oldN !== null && newN !== null ? 'num' : '';
    return '<tr>'
      + '<td><input class="sel" type="checkbox" data-row="' + idx + '"' + (selected.has(idx) ? ' checked' : '') + ' /></td>'
      + '<td class="ts">' + esc(formatLogTimestamp(r.TimeStamp)) + '</td>'
      + '<td class="usr">' + esc(r.User) + '</td>'
      + '<td><span class="cubelink" data-row="' + idx + '">' + esc(r.Cube) + '</span></td>'
      + '<td>' + esc((r.Tuple || []).join(' · ')) + '</td>'
      + '<td class="' + numCls + '">' + esc(r.OldValue) + '</td>'
      + '<td class="' + numCls + ' ' + dirCls + '">' + esc(r.NewValue) + '</td>'
      + '<td>' + esc(r.StatusMessage) + '</td>'
      + '</tr>';
  }).join('');
}

window.addEventListener('message', (e: MessageEvent<HostToWebview>) => {
  const d = e.data;
  if (d.cubeDims) {
    if (d.cubeDims.cube === el('cubeInput').value) { showDimFilters(d.cubeDims.dims); }
    return;
  }
  if (d.dimElements) {
    const { dim, names } = d.dimElements;
    loadedDims.add(dim);
    for (const sel of dimFilterSelects().filter((s) => s.dataset.dim === dim)) {
      sel.innerHTML = allOption() + names.map((n) => '<option value="' + esc(n) + '">' + esc(n) + '</option>').join('');
      syncTitleCombo(sel);
    }
    return;
  }
  if (d.names) {
    serverNames = d.names;
    fillList('cubeInput', rows.map((r) => r.Cube));
    fillList('userInput', rows.map((r) => r.User));
    return;
  }
  if (d.undoDone) {
    undoing = false;
    updateUndo();
    if (d.reload) { load(); }
    return;
  }
  if (d.seq !== undefined && d.seq !== loadSeq) { return; }
  setBusy(false);
  if (d.error) {
    undoing = false;
    updateUndo();
    el('dot').className = 'dot err';
    el('error').textContent = d.error;
    el('status').textContent = '';
    return;
  }
  el('dot').className = 'dot';
  el('error').textContent = '';
  rows = d.entries || [];
  total = d.total || 0;
  selected = new Set();
  el('allChk').checked = false;
  updateUndo();
  // The host sends back which window it really ran —
  // swapped bounds and the resolved quick selection are thereby visible
  // in the fields, instead of the form claiming something different from the table.
  if (d.fromLocal) { el('fromInput').value = d.fromLocal; }
  if (d.toLocal !== undefined) { el('toInput').value = d.toLocal; }
  fillList('cubeInput', rows.map((r) => r.Cube));
  fillList('userInput', rows.map((r) => r.User));
  updateNote();
  render();
});

// Element per dimension, only with a cube: one picker per dimension, its elements
// fetched when first opened. Narrows the rows, not the read (the window does that).
const loadedDims = new Set<string>();
const allOption = (): string => '<option value="">' + esc(TX.all) + '</option>';
function dimFilterSelects(): HTMLSelectElement[] {
  return Array.from(el('dimFilters').querySelectorAll('select'));
}
function showDimFilters(dims: string[]): void {
  const box = el('dimFilters');
  box.innerHTML = '';
  for (const dim of dims) {
    const label = document.createElement('label');
    label.textContent = dim + ' ';
    const sel = document.createElement('select');
    sel.dataset.dim = dim;
    sel.innerHTML = allOption();
    label.appendChild(attachTitleCombo(sel, '', () => {
      if (!loadedDims.has(dim)) { vscode.postMessage({ type: 'dimElements', dim }); }
    }, { byLabel: true }));
    box.appendChild(label);
  }
}
el('cubeInput').addEventListener('change', () => {
  el('dimFilters').innerHTML = '';
  const cube = el('cubeInput').value;
  if (cube) { vscode.postMessage({ type: 'cubeDims', cube }); }
});
// Cubes and users: the filterable picker of the cube viewer's context (filterCombo.ts).
mountTitleCombo(el('cubeInput') as HTMLSelectElement);
mountTitleCombo(el('userInput') as HTMLSelectElement);
// Fills the bounds from the preselected quick window; it does not search.
el('winSel').dispatchEvent(new Event('change'));
vscode.postMessage({ type: 'names' });
