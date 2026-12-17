// Cube export dialog: per dimension a selection (picked in the dimension
// browser, as in the cube viewer) and the column text (element name or an
// alias); filters and separator; the host does the rest.
import { getL10n, fmt } from '../_shared/l10n';
import { getVsCodeApi } from '../_shared/vscodeApi';
import { escapeHtml as esc } from '../htmlUtils';
import type { ToClient, ToHost } from '../../cubeExport/protocol';
import type { DimPick } from '../../cubeExport/cubeExportPure';

const vscodeApi = getVsCodeApi<ToHost>();
const L = getL10n();
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

interface Row {
  pick: DimPick; aliases: string[];
  /** Consolidated members of the current pick, once the host counted them. */
  consolidated?: { n: number; of: number };
}
let rows: Row[] = [];

function summary(p: DimPick): string {
  switch (p.mode) {
    case 'leaves': return L.leaves;
    case 'list': return `${fmt(L, 'elements', String(p.elements.length))}: ${p.elements.slice(0, 5).join(', ')}${p.elements.length > 5 ? ', …' : ''}`;
    case 'expression': return `${L.expression}: ${p.expression}`;
  }
}

/** Under "skip consolidated" a chosen C element contributes nothing: say so in its row. */
function consolidatedHint(r: Row): string {
  const c = r.consolidated;
  if (!c || c.n === 0 || !$<HTMLInputElement>('skipConsolidated').checked) { return ''; }
  const text = c.n === c.of ? L.allConsolidated : fmt(L, 'someConsolidated', String(c.n), String(c.of));
  return `<div class="hint${c.n === c.of ? ' bad' : ''}">${esc(text)}</div>`;
}

function rowHtml(r: Row, i: number): string {
  const p = r.pick;
  const opts = [`<option value="">${esc(L.elementName)}</option>`,
    ...r.aliases.map(a => `<option value="${esc(a)}"${a === p.alias ? ' selected' : ''}>${esc(a)}</option>`)].join('');
  const title = p.mode === 'list' ? p.elements.join('\n') : p.mode === 'expression' ? p.expression : '';
  return `<td class="dim">${esc(p.dim)}</td>
    <td><div class="pick">
      <span class="summary" title="${esc(title)}">${esc(summary(p))}</span>
      <button class="secondary" data-pick="${i}">${esc(L.choose)}</button>
      <button class="secondary" data-reset="${i}"${p.mode === 'leaves' ? ' hidden' : ''}>${esc(L.reset)}</button>
    </div>
    ${consolidatedHint(r)}</td>
    <td><select data-alias="${i}"${r.aliases.length ? '' : ' disabled'}>${opts}</select></td>`;
}

function renderRow(i: number): void {
  const tr = (document.querySelector('#dims tbody') as HTMLTableSectionElement).rows[i];
  const r = rows[i];
  if (tr && r) { tr.innerHTML = rowHtml(r, i); }
}

function samePick(a: DimPick, b: DimPick): boolean {
  const set = (p: DimPick): string => p.mode === 'list' ? p.elements.join('\n') : p.mode === 'expression' ? p.expression : '';
  return a.mode === b.mode && set(a) === set(b);
}

function showError(text: string): void {
  const el = $('error');
  el.textContent = text;
  el.hidden = !text;
}

document.addEventListener('change', (e) => {
  const t = e.target as HTMLSelectElement;
  if (t.id === 'skipConsolidated') { rows.forEach((_, i) => renderRow(i)); return; }
  const r = rows[Number(t.dataset.alias)];
  if (r) { r.pick.alias = t.value; }
});

document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.dataset.pick !== undefined) {
    const i = Number(t.dataset.pick);
    if (rows[i]) { vscodeApi.postMessage({ type: 'pick', i, current: rows[i].pick }); }
  } else if (t.dataset.reset !== undefined) {
    const i = Number(t.dataset.reset);
    const r = rows[i];
    if (r) { r.pick = { dim: r.pick.dim, hier: r.pick.hier, alias: r.pick.alias, mode: 'leaves' }; r.consolidated = undefined; renderRow(i); }
  }
});

$('export').addEventListener('click', () => {
  showError('');
  // Disabled at once: the host only answers after the save dialog closes.
  $<HTMLButtonElement>('export').disabled = true;
  vscodeApi.postMessage({
    type: 'export',
    picks: rows.map(r => r.pick),
    filters: {
      skipZero: $<HTMLInputElement>('skipZero').checked,
      skipConsolidated: $<HTMLInputElement>('skipConsolidated').checked,
      skipRuleDerived: $<HTMLInputElement>('skipRule').checked,
    },
    sep: $<HTMLSelectElement>('sep').value,
    header: $<HTMLInputElement>('header').checked,
    sandbox: $<HTMLSelectElement>('sandbox').value,
  });
});

window.addEventListener('message', (ev: MessageEvent<ToClient>) => {
  const m = ev.data;
  if (m.type === 'init') {
    rows = m.dims.map(d => ({ pick: { dim: d.dim, hier: d.hier, alias: '', mode: 'leaves' }, aliases: d.aliases }));
    const sb = $<HTMLSelectElement>('sandbox');
    sb.insertAdjacentHTML('beforeend', m.sandboxes.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join(''));
    sb.value = m.sandboxes.includes(m.activeSandbox) ? m.activeSandbox : '';
    $('sandboxRow').hidden = m.sandboxes.length === 0;
    $('loading').hidden = true;
    $('dims').hidden = false;
    $<HTMLButtonElement>('export').disabled = false;
    (document.querySelector('#dims tbody') as HTMLElement).innerHTML = rows.map((r, i) => `<tr>${rowHtml(r, i)}</tr>`).join('');
  } else if (m.type === 'picked') {
    const r = rows[m.i];
    // The alias the user had active in the browser becomes the column text,
    // as long as this dimension offers it; it can be changed in the row.
    if (r) { r.pick = { ...m.pick, alias: r.aliases.includes(m.pick.alias ?? '') ? m.pick.alias : '' }; r.consolidated = undefined; renderRow(m.i); }
  } else if (m.type === 'consolidated') {
    const r = rows[m.i];
    // Only for the pick it was counted for: a newer pick or a reset may have come first.
    if (r && samePick(r.pick, m.pick)) { r.consolidated = { n: m.consolidated, of: m.total }; renderRow(m.i); }
  } else if (m.type === 'done') {
    $<HTMLButtonElement>('export').disabled = false;
  } else if (m.type === 'error') {
    $('loading').hidden = true;
    $<HTMLButtonElement>('export').disabled = rows.length === 0;
    showError(m.message);
  }
});

vscodeApi.postMessage({ type: 'ready' });
