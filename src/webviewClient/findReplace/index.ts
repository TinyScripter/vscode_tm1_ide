export {};
import { buildSnippet } from '../_shared/findSnippet';
import { getL10n, fmt } from '../_shared/l10n';
import { getVsCodeApi } from '../_shared/vscodeApi';
import type { HostToWebview, WebviewToHost } from '../../findReplace/protocol';

const vscode = getVsCodeApi<WebviewToHost>();
const L = getL10n();

const $ = (id: string) => document.getElementById(id)!;
const q = $('fr-q') as HTMLInputElement;
const r = $('fr-r') as HTMLInputElement;
const wordT = $('fr-word') as HTMLInputElement;
const rxT = $('fr-rx') as HTMLInputElement;
const procT = $('fr-proc') as HTMLInputElement;
const ruleT = $('fr-rule') as HTMLInputElement;
const prefixI = $('fr-prefix') as HTMLInputElement;
const suffixI = $('fr-suffix') as HTMLInputElement;
const containsI = $('fr-contains') as HTMLInputElement;
const results = $('fr-results');
const summary = $('fr-summary');
const replaceBtn = $('fr-replace') as HTMLButtonElement;

function opts() { return { wholeWord: wordT.checked, regex: rxT.checked }; }

/** comma-separated → trimmed non-empty list */
function splitList(v: string): string[] {
  return v.split(',').map(s => s.trim()).filter(s => s !== '');
}

function filter() {
  return {
    includeProcesses: procT.checked,
    includeRules: ruleT.checked,
    prefixes: splitList(prefixI.value),
    suffixes: splitList(suffixI.value),
    contains: splitList(containsI.value),
    includeControl: (document.getElementById('fr-control') as HTMLInputElement).checked,
  };
}

$('fr-search').addEventListener('click', () =>
  vscode.postMessage({ type: 'search', query: q.value, opts: opts(), filter: filter() }));

// Guards a double-click: a second apply must not fire while the first round-trip
// is still open (it would run against the same selection and prepend a duplicate
// report). Re-enabled when the report arrives.
let applying = false;

replaceBtn.addEventListener('click', () => {
  if (applying || replaceBtn.disabled) { return; }
  const selected = [...checked].filter(([, on]) => on).map(([id]) => id);
  applying = true;
  replaceBtn.disabled = true;
  vscode.postMessage({ type: 'replace', query: q.value, replacement: r.value, opts: opts(), selected });
});

r.addEventListener('input', () => {
  replaceBtn.disabled = applying || checked.size === 0 || r.value === '';
});

wordT.addEventListener('change', resetOnOptsChange);
rxT.addEventListener('change', resetOnOptsChange);
// Editing the query after a search invalidates the shown results: their match ids
// belong to the old query, so Replace must not run against them. Clear + disable
// until the user searches again.
q.addEventListener('input', resetOnOptsChange);

function resetOnOptsChange(): void {
  clearResults();
  summary.textContent = '';
  replaceBtn.disabled = true;
}

window.addEventListener('message', ev => {
  const m = ev.data as HostToWebview;
  if (m.type === 'results') { renderResults(m.groups, m.unreadable ?? []); }
  else if (m.type === 'report') { renderReport(m.report); }
  else if (m.type === 'replaceEnded') {
    if (m.error) { showReportBlock([reportLine(`❌ ${m.error}`)]); }
    endApply();
  }
});

type Group = Extract<HostToWebview, { type: 'results' }>['groups'][number];

/** Selection per match id. The rows of a group far below are not drawn yet, so the DOM cannot hold it. */
const checked = new Map<string, boolean>();
/** Height of one match row until it is drawn (the scrollbar stays about right). */
const ROW_H_ESTIMATE = 20;
// Draws a group's rows when it comes near the view: 15 000 matches were
// 105 000 DOM nodes and a 0.8 s freeze (w-perf-O2).
const lazyRows = new IntersectionObserver(entries => {
  for (const e of entries) {
    if (!e.isIntersecting) { continue; }
    const body = e.target as HTMLElement & { group?: Group };
    lazyRows.unobserve(body);
    // Drawn once: the element need not keep the group's matches alive after that.
    if (body.group) { drawRows(body, body.group); delete body.group; }
  }
}, { rootMargin: '800px 0px' });

function clearResults(): void {
  lazyRows.disconnect();
  checked.clear();
  results.textContent = '';
}

function renderResults(groups: Group[], unreadable: string[]): void {
  clearResults();
  let total = 0;
  for (const g of groups) {
    const head = document.createElement('div');
    head.className = 'fr-obj';
    head.textContent = `${g.objectKind === 'rule' ? '⊟' : '⚙'} ${g.objectName}`;
    head.addEventListener('click', () => {
      const first = g.matches[0];
      vscode.postMessage({
        type: 'open', objectKind: g.objectKind, objectName: g.objectName,
        unit: first?.unit, line: first?.match.line,
      });
    });
    results.appendChild(head);
    for (const fm of g.matches) { checked.set(fm.id, true); }
    total += g.matches.length;
    const body = Object.assign(document.createElement('div'), { group: g });
    body.style.height = `${g.matches.length * ROW_H_ESTIMATE}px`;
    results.appendChild(body);
    lazyRows.observe(body);
  }
  summary.textContent = fmt(L, 'matchesSummary', total, groups.length);
  replaceBtn.disabled = total === 0 || r.value === '';

  if (unreadable.length > 0) {
    const warn = document.createElement('div');
    warn.className = 'fr-warn';
    warn.textContent = fmt(L, 'couldNotRead', unreadable.join(', '));
    results.appendChild(warn);
  }
}

// shortcut: a group is drawn whole once it nears the view — one object with
// thousands of matches still freezes; draw in slices if that shows up.
function drawRows(body: HTMLElement, g: Group): void {
  body.style.height = '';
  for (const fm of g.matches) {
    const row = document.createElement('div');
    row.className = 'fr-row';
    // checkbox + badge + line number: clicking toggles selection (label wrap)
    const sel = document.createElement('label');
    sel.className = 'fr-sel';
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.className = 'fr-cb'; cb.checked = checked.get(fm.id) ?? false; cb.dataset.id = fm.id;
    cb.addEventListener('change', () => checked.set(fm.id, cb.checked));
    sel.appendChild(cb);
    const badge = document.createElement('span');
    badge.className = 'fr-badge'; badge.textContent = fm.unit;
    sel.appendChild(badge);
    const ln = document.createElement('span');
    ln.className = 'fr-ln'; ln.textContent = String(fm.match.line);
    sel.appendChild(ln);
    row.appendChild(sel);
    // snippet (after the line number): clicking jumps to this exact match
    const parts = buildSnippet(fm.match.lineText, fm.match.column, fm.match.length);
    const snip = document.createElement('span');
    snip.className = 'fr-snip';
    snip.addEventListener('click', () => vscode.postMessage({
      type: 'open', objectKind: g.objectKind, objectName: g.objectName,
      unit: fm.unit, line: fm.match.line,
    }));
    if (parts.truncatedLeft) { snip.appendChild(document.createTextNode('…')); }
    snip.appendChild(document.createTextNode(parts.before));
    const hit = document.createElement('span'); hit.className = 'fr-match'; hit.textContent = parts.match;
    snip.appendChild(hit);
    snip.appendChild(document.createTextNode(parts.after));
    if (parts.truncatedRight) { snip.appendChild(document.createTextNode('…')); }
    row.appendChild(snip);
    body.appendChild(row);
  }
}

/** Compact, comma-joined names line prefixed with a status symbol. */
function namesLine(symbol: string, names: string[]): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'fr-names';
  el.textContent = `${symbol} ${names.join(', ')}`;
  return el;
}

function reportLine(text: string): HTMLDivElement {
  const div = document.createElement('div'); div.className = 'fr-report';
  div.textContent = text;
  return div;
}

/** Puts the report block on top of the results, replacing the prior one — a
 *  repeated apply must not stack duplicate report divs. */
function showReportBlock(lines: HTMLElement[]): void {
  document.getElementById('fr-report-block')?.remove();
  const block = document.createElement('div');
  block.id = 'fr-report-block';
  for (const l of lines) { block.appendChild(l); }
  results.prepend(block);
}

/** Apply round-trip done: re-enable Replace (subject to the usual guards). */
function endApply(): void {
  applying = false;
  replaceBtn.disabled = checked.size === 0 || r.value === '';
}

function renderReport(rep: Extract<HostToWebview, { type: 'report' }>['report']): void {
  const lines: HTMLElement[] = [reportLine(rep.failed
    ? `❌ ${fmt(L, 'replaceFailed', rep.failed.object, rep.failed.error, rep.applied.length, rep.notAttempted.length)}`
    : `✅ ${rep.applied.length === 1 ? L.replacedInOneObject : fmt(L, 'replacedInObjects', rep.applied.length)}`)];

  // Surface WHICH objects, not just counts: ✓ written, ○ not attempted (after a
  // failure). Names are data — no l10n key needed. The failed object itself is
  // already named in the localized line above.
  if (rep.applied?.length > 0) { lines.push(namesLine('✓', rep.applied)); }
  if (rep.notAttempted?.length > 0) { lines.push(namesLine('○', rep.notAttempted)); }
  if (rep.skipped && rep.skipped > 0) {
    const warn = document.createElement('div');
    warn.className = 'fr-warn';
    warn.textContent = `⚠ ${fmt(L, 'skippedStale', rep.skipped)}`;
    lines.push(warn);
  }

  showReportBlock(lines);
  endApply();
}
