// Conflict dialog: someone else saved the object while it was open here.
// A three-way merge as in the usual merge tools: left the server's version,
// right the user's (both read-only), in the middle the RESULT, editable and
// the only thing applied. The result starts merged: what only one side
// changed is already in. Where both changed the same lines (a conflict) it
// holds the user's lines until a decision: → takes the server's, ← the
// user's, both in turn keeps both. Whole-value fields (a process's header)
// are picked as a whole. What "apply" does is the caller's (`onApply`).
//
// Used by the process editor (four code sections + header) and the rule
// editor (one section). The labels come from the editor's own L10n map.
import * as monaco from 'monaco-editor';
import { askConfirm, ensureStyle } from './confirmDialog';
import { getL10n, fmt } from './l10n';
import { escapeHtml as esc } from '../htmlUtils';
import { initialLines, mergeChunks, mergeHeaderField, type Chunk } from './mergePure';

const L = getL10n();

/** One text merged line by line, e.g. a process's prolog or a cube's rules. */
interface MergeSection { key: string; label: string; base: string; server: string; mine: string }
/** One value picked as a whole, e.g. a process's parameter list. */
interface MergeField { key: string; label: string; base: unknown; server: unknown; mine: unknown }

export interface MergeDialogSpec {
  /** Object name for the title. */
  name: string;
  /** Monaco language of the three panes. */
  language: string;
  sections: MergeSection[];
  fields?: MergeField[];
  /**
   * The user applied the result: merged text per section key (line ends as
   * in the user's text) and the keys of the fields that take the server's
   * value. `save`: the user chose "Apply and Save".
   */
  onApply(result: Record<string, string>, serverFields: Set<string>, save: boolean): void;
}

const CSS = `
/* An editor's own .tabs or .toolbar rule with display would beat the hidden attribute. */
.tm1-merge-box [hidden] { display: none !important; }
.tm1-merge-box { width: 96vw; height: 90vh; max-width: none; display: flex; flex-direction: column; padding: 0; overflow: hidden; box-sizing: border-box; }
.tm1-merge-head { padding: 10px 12px 8px; }
.tm1-merge-head .tm1-confirm-message { margin: 0 0 4px; }
.tm1-merge-hint { color: var(--vscode-descriptionForeground); font-size: 12px; }
.tm1-merge-cols { display: flex; font-size: 12px; font-weight: 600; border-bottom: 1px solid var(--vscode-panel-border); }
.tm1-merge-cols span { flex: 1; padding: 4px 12px; }
.tm1-merge-cols span.result { flex: 1.3; }
.tm1-merge-body { flex: 1; min-height: 0; position: relative; }
.tm1-merge-panes { position: absolute; inset: 0; display: flex; }
.tm1-merge-pane { flex: 1; min-width: 0; height: 100%; }
.tm1-merge-pane.result { flex: 1.3; }
.tm1-merge-pane + .tm1-merge-pane { border-left: 1px solid var(--vscode-panel-border); }
.tm1-m-theirs { background: var(--vscode-merge-incomingContentBackground, rgba(64, 166, 255, 0.18)); }
.tm1-m-mine { background: var(--vscode-merge-currentContentBackground, rgba(64, 200, 174, 0.18)); }
.tm1-m-conflict { background: var(--vscode-inputValidation-errorBackground, rgba(255, 80, 80, 0.25)); }
.tm1-m-resolved { background: var(--vscode-merge-commonContentBackground, rgba(96, 96, 96, 0.2)); }
.tm1-m-take { cursor: pointer; }
.tm1-merge-pad { background: repeating-linear-gradient(-45deg, transparent 0 4px, var(--vscode-panel-border) 4px 5px); opacity: 0.5; }
.tm1-m-take.to-right::before { content: '→'; }
.tm1-m-take.to-left::before { content: '←'; }
.tm1-m-take::before { display: block; text-align: center; font-weight: bold; color: var(--vscode-textLink-foreground); }
.tm1-merge-header { position: absolute; inset: 0; overflow: auto; padding: 8px 12px; box-sizing: border-box; }
.tm1-merge-field { margin-bottom: 14px; }
.tm1-merge-field h4 { margin: 0 0 4px; display: flex; gap: 12px; align-items: center; }
.tm1-merge-field h4 .conflict { color: var(--vscode-errorForeground); font-weight: normal; font-size: 12px; }
.tm1-merge-field label { font-weight: normal; font-size: 12px; display: inline-flex; gap: 4px; align-items: center; }
.tm1-merge-pair { display: flex; gap: 8px; }
.tm1-merge-pair pre { flex: 1; margin: 0; padding: 6px; max-height: 240px; overflow: auto; font-family: var(--vscode-editor-font-family); font-size: 12px;
  background: var(--vscode-textCodeBlock-background, var(--vscode-editor-background)); border: 1px solid var(--vscode-panel-border); }
.tm1-merge-pair pre.chosen { outline: 2px solid var(--vscode-focusBorder); }
.toolbar.tm1-merge-actions { border-bottom: none; border-top: 1px solid var(--vscode-panel-border); }
.tm1-merge-actions .spacer { flex: 1; }
.tm1-merge-actions .note { font-size: 12px; }
.tm1-merge-actions .note.open { color: var(--vscode-errorForeground); }
`;

function ensureMergeStyle(): void {
  ensureStyle();
  if (document.getElementById('tm1-merge-style')) { return; }
  const style = document.createElement('style');
  style.id = 'tm1-merge-style';
  style.textContent = CSS;
  document.head.appendChild(style);
}

/** The save button's icons from the editor toolbar, so both buttons look alike. */
function saveIcons(): string {
  return Array.from(document.querySelectorAll('#btn-save img')).map(img => img.outerHTML).join('');
}

const splitLines = (t: string): string[] => t.split(/\r?\n/);
const STICKY = { stickiness: 1 as monaco.editor.TrackedRangeStickiness };
const HEADER = '#header';

/** A changed stretch in the result, tracked through edits by a decoration. */
interface Block {
  chunk: Chunk;
  /** Decoration id in the result model; its range runs from the block's first line to the start of the line after it. */
  deco: string;
  /** Sides taken into a conflict, in click order; empty = undecided. */
  taken: Array<'theirs' | 'mine'>;
}

interface Section {
  key: string;
  label: string;
  server: monaco.editor.ITextModel;
  mine: monaco.editor.ITextModel;
  /** Ends with one extra line break, so every block is whole lines `[start, start of next)` — also the last. */
  result: monaco.editor.ITextModel;
  blocks: Block[];
  /** Arrow clicks for Ctrl+Z / Ctrl+Y: an undo restores the text, but not the block's own range and choice. */
  undo: TakeStep[];
  redo: TakeStep[];
}

interface BlockState { range: monaco.IRange; taken: Array<'theirs' | 'mine'> }
/** One arrow click: the block before and after, keyed by the model's version on either side. */
interface TakeStep { b: Block; before: BlockState; after: BlockState; vBefore: number; vAfter: number }

let open = false;

export function openMergeDialog(spec: MergeDialogSpec): void {
  if (open) { return; }
  open = true;
  ensureMergeStyle();
  const previouslyFocused = document.activeElement as HTMLElement | null;
  const eol = /\r\n/.test(spec.sections.map(s => s.mine).join('')) ? '\r\n' : '\n';

  // ── Sections: chunks, models, tracked blocks ──
  const sections: Section[] = spec.sections.map(sp => {
    const chunks = mergeChunks(splitLines(sp.base), splitLines(sp.mine), splitLines(sp.server));
    const result = monaco.editor.createModel(chunks.flatMap(initialLines).map(l => l + '\n').join(''), spec.language);
    const blocks: Block[] = [];
    let line = 1;
    for (const chunk of chunks) {
      const n = initialLines(chunk).length;
      if (chunk.kind !== 'same') {
        const [deco] = result.deltaDecorations([], [{ range: new monaco.Range(line, 1, line + n, 1), options: STICKY }]);
        blocks.push({ chunk, deco, taken: [] });
      }
      line += n;
    }
    return {
      key: sp.key,
      label: sp.label,
      server: monaco.editor.createModel(sp.server, spec.language),
      mine: monaco.editor.createModel(sp.mine, spec.language),
      result,
      blocks,
      undo: [],
      redo: [],
    };
  });
  const byKey = new Map(sections.map(s => [s.key, s]));

  // ── Header: whole fields ──
  const header = (spec.fields ?? [])
    .map(f => ({ ...f, ...mergeHeaderField(f.base, f.mine, f.server) }))
    .filter(h => h.differs);
  const takeServer = new Map(header.map(h => [h.key, h.takeServer]));
  const decided = new Set<string>(header.filter(h => !h.conflict).map(h => h.key));
  const showTabs = sections.length > 1 || header.length > 0;

  // ── Layout: the editor's own strips ──
  const backdrop = document.createElement('div');
  backdrop.className = 'tm1-confirm-backdrop';
  const box = document.createElement('div');
  box.className = 'tm1-confirm-box tm1-merge-box';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.innerHTML = `
    <div class="tm1-merge-head">
      <div class="tm1-confirm-message">${esc(fmt(L, 'mergeTitle', spec.name))}</div>
      <div class="tm1-merge-hint">${esc(L.mergeHint)}</div>
    </div>
    <div class="tabs tm1-merge-tabs"${showTabs ? '' : ' hidden'}></div>
    <div class="tm1-merge-cols"><span>${esc(L.mergeServer)}</span><span class="result">${esc(L.mergeResult)}</span><span>${esc(L.mergeMine)}</span></div>
    <div class="tm1-merge-body">
      <div class="tm1-merge-panes"><div class="tm1-merge-pane"></div><div class="tm1-merge-pane result"></div><div class="tm1-merge-pane"></div></div>
      <div class="tm1-merge-header" hidden></div>
    </div>
    <div class="toolbar tm1-merge-actions">
      <span class="note"></span>
      <span class="spacer"></span>
      <button type="button" data-act="cancel">${esc(L.mergeCancel)}</button>
      <button type="button" data-act="apply">${esc(L.mergeApply)}</button>
      <button type="button" class="icon-btn" data-act="save">${saveIcons()}${esc(L.mergeApplySave)}</button>
    </div>`;
  backdrop.appendChild(box);
  document.body.appendChild(backdrop);
  const $ = <T extends HTMLElement>(sel: string) => box.querySelector(sel) as T;
  const tabs = $('.tm1-merge-tabs');
  const panes = $('.tm1-merge-panes');
  const headerPane = $('.tm1-merge-header');
  const note = $('.note');
  const [leftHost, midHost, rightHost] = Array.from(panes.children) as HTMLElement[];

  // Plain editors, not Monaco's diff editor: its diff runs in a web worker,
  // and the webview's worker is a stub that never answers.
  const common: monaco.editor.IStandaloneEditorConstructionOptions = {
    automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false, overviewRulerLanes: 0,
    // Long lines stay readable: a horizontal scrollbar that is always there, as in the editor (no word wrap).
    wordWrap: 'off', scrollbar: { horizontal: 'visible', horizontalScrollbarSize: 12 },
  };
  const left = monaco.editor.create(leftHost, { ...common, readOnly: true, glyphMargin: false });
  // Glyph margins sit on each editor's left edge: the result's borders the
  // server pane (→), the user's pane's borders the result (←).
  const mid = monaco.editor.create(midHost, { ...common, glyphMargin: true });
  const right = monaco.editor.create(rightHost, { ...common, readOnly: true, glyphMargin: true });
  const decos = { left: left.createDecorationsCollection(), mid: mid.createDecorationsCollection(), right: right.createDecorationsCollection() };

  let current: string = sections[0]?.key ?? HEADER;
  const sec = (): Section | undefined => byKey.get(current);

  const rangeOf = (s: Section, b: Block): monaco.Range => s.result.getDecorationRange(b.deco) ?? new monaco.Range(1, 1, 1, 1);
  const blockLines = (s: Section, b: Block): string[] => {
    const r = rangeOf(s, b);
    return r.isEmpty() ? [] : s.result.getValueInRange(r).replace(/\r?\n$/, '').split(/\r?\n/);
  };
  /** A conflict nobody decided yet: nothing taken, text untouched. */
  const isOpen = (s: Section, b: Block): boolean =>
    b.chunk.kind === 'conflict' && b.taken.length === 0 && blockLines(s, b).join('\n') === b.chunk.mine.join('\n');
  const openIn = (s: Section): number => s.blocks.filter(b => isOpen(s, b)).length;
  const openHeader = (): number => header.filter(h => !decided.has(h.key)).length;
  const openTotal = (): number => sections.reduce((n, s) => n + openIn(s), 0) + openHeader();

  /** Put `lines` into a block of the result, as one undo step inside the dialog. */
  function setBlock(s: Section, b: Block, lines: string[], takenBefore: Array<'theirs' | 'mine'>): void {
    const r = rangeOf(s, b);
    s.result.pushStackElement();
    const vBefore = s.result.getAlternativeVersionId();
    s.result.pushEditOperations([], [{ range: r, text: lines.map(l => l + '\n').join('') }], () => null);
    s.result.pushStackElement();
    const start = r.startLineNumber;
    const range = new monaco.Range(start, 1, start + lines.length, 1);
    [b.deco] = s.result.deltaDecorations([b.deco], [{ range, options: STICKY }]);
    s.undo.push({ b, before: { range: r, taken: takenBefore }, after: { range, taken: [...b.taken] }, vBefore, vAfter: s.result.getAlternativeVersionId() });
    s.redo = [];
  }

  function restore(s: Section, b: Block, st: BlockState): void {
    [b.deco] = s.result.deltaDecorations([b.deco], [{ range: st.range, options: STICKY }]);
    b.taken = [...st.taken];
  }

  /** After Ctrl+Z / Ctrl+Y: if the model is back at either side of an arrow click, put that block back too. */
  function onUndoRedo(s: Section, e: monaco.editor.IModelContentChangedEvent): void {
    const v = s.result.getAlternativeVersionId();
    if (e.isUndoing) {
      const step = s.undo[s.undo.length - 1];
      if (step?.vBefore === v) { s.undo.pop(); s.redo.push(step); restore(s, step.b, step.before); }
    } else if (e.isRedoing) {
      const step = s.redo[s.redo.length - 1];
      if (step?.vAfter === v) { s.redo.pop(); s.undo.push(step); restore(s, step.b, step.after); }
    }
  }

  function take(s: Section, b: Block, side: 'theirs' | 'mine'): void {
    if (b.chunk.kind === 'conflict') {
      // A second side appends: both versions, in click order.
      if (b.taken.includes(side)) { return; }
      const before = [...b.taken];
      b.taken.push(side);
      setBlock(s, b, b.taken.flatMap(t => b.chunk[t]), before);
    } else {
      const before = [...b.taken];
      b.taken = [side];
      setBlock(s, b, b.chunk[side], before);
    }
    refresh();
  }

  const mineArrowLine = (s: Section, b: Block): number => Math.min(b.chunk.mAt + 1, Math.max(1, s.mine.getLineCount()));
  const lineRange = (from: number, to: number) => new monaco.Range(from, 1, Math.max(from, to - 1), 1);

  /** Padding zones per pane, rebuilt on every paint. */
  const zones = new Map<monaco.editor.IStandaloneCodeEditor, string[]>();
  /** Arrows inside padding, by zone id: Monaco reports a click there as a view-zone target, the element never sees it. */
  const zoneArrows = new Map<string, () => void>();
  type Arrow = { cls: string; hover: string; onTake: () => void };
  /** `arrow`: the block has no line in this pane, so its arrow sits in the padding's margin instead of on a line. */
  function pad(e: monaco.editor.IStandaloneCodeEditor, add: Array<[number, number, Arrow?]>): void {
    e.changeViewZones(acc => {
      (zones.get(e) ?? []).forEach(id => { acc.removeZone(id); zoneArrows.delete(id); });
      zones.set(e, add.filter(([, h]) => h > 0).map(([after, h, arrow]) => {
        const dom = document.createElement('div');
        dom.className = 'tm1-merge-pad';
        let marginDomNode: HTMLElement | undefined;
        if (arrow) {
          marginDomNode = document.createElement('div');
          const a = document.createElement('div');
          a.className = `tm1-m-take ${arrow.cls}`;
          a.title = arrow.hover;
          a.style.width = '18px';
          marginDomNode.appendChild(a);
        }
        const id = acc.addZone({ afterLineNumber: after, heightInLines: h, domNode: dom, marginDomNode });
        if (arrow) { zoneArrows.set(id, arrow.onTake); }
        return id;
      }));
    });
  }

  function paint(): void {
    const s = sec();
    if (!s) { return; }
    const midDecos: monaco.editor.IModelDeltaDecoration[] = [];
    const leftDecos: monaco.editor.IModelDeltaDecoration[] = [];
    const rightDecos: monaco.editor.IModelDeltaDecoration[] = [];
    for (const b of s.blocks) {
      const r = rangeOf(s, b);
      const k = b.chunk.kind;
      const cls = k === 'conflict' ? (isOpen(s, b) ? 'tm1-m-conflict' : 'tm1-m-resolved') : k === 'theirs' ? 'tm1-m-theirs' : 'tm1-m-mine';
      if (!r.isEmpty()) { midDecos.push({ range: lineRange(r.startLineNumber, r.endLineNumber), options: { isWholeLine: true, className: cls } }); }
      if (!r.isEmpty()) { midDecos.push({ range: new monaco.Range(r.startLineNumber, 1, r.startLineNumber, 1), options: { glyphMarginClassName: 'tm1-m-take to-right', glyphMarginHoverMessage: { value: L.mergeTakeServer } } }); }
      const sCls = k === 'conflict' ? 'tm1-m-conflict' : 'tm1-m-theirs';
      const mCls = k === 'conflict' ? 'tm1-m-conflict' : 'tm1-m-mine';
      if (b.chunk.theirs.length && k !== 'mine') { leftDecos.push({ range: lineRange(b.chunk.sAt + 1, b.chunk.sAt + 1 + b.chunk.theirs.length), options: { isWholeLine: true, className: sCls } }); }
      if (b.chunk.mine.length && k !== 'theirs') { rightDecos.push({ range: lineRange(b.chunk.mAt + 1, b.chunk.mAt + 1 + b.chunk.mine.length), options: { isWholeLine: true, className: mCls } }); }
      const ml = mineArrowLine(s, b);
      if (b.chunk.mine.length) rightDecos.push({ range: new monaco.Range(ml, 1, ml, 1), options: { glyphMarginClassName: 'tm1-m-take to-left', glyphMarginHoverMessage: { value: L.mergeTakeMine } } });
    }
    decos.mid.set(midDecos);
    decos.left.set(leftDecos);
    decos.right.set(rightDecos);
    // Every changed block gets the same height in all three panes: the
    // shorter ones are padded below it, so blocks and arrows stay on one row.
    const padL: Array<[number, number]> = [];
    const padM: Array<[number, number, Arrow?]> = [];
    const padR: Array<[number, number, Arrow?]> = [];
    for (const b of s.blocks) {
      const r = rangeOf(s, b);
      const rl = r.endLineNumber - r.startLineNumber;
      const h = Math.max(b.chunk.theirs.length, rl, b.chunk.mine.length);
      padL.push([b.chunk.sAt + b.chunk.theirs.length, h - b.chunk.theirs.length]);
      padM.push([r.startLineNumber - 1 + rl, h - rl, rl ? undefined : { cls: 'to-right', hover: L.mergeTakeServer, onTake: () => take(s, b, 'theirs') }]);
      padR.push([b.chunk.mAt + b.chunk.mine.length, h - b.chunk.mine.length, b.chunk.mine.length ? undefined : { cls: 'to-left', hover: L.mergeTakeMine, onTake: () => take(s, b, 'mine') }]);
    }
    pad(left, padL);
    pad(mid, padM);
    pad(right, padR);
  }

  function renderTabs(): void {
    const items: Array<[string, string, number, number]> = sections.map(s => [s.key, s.label, openIn(s), s.blocks.length]);
    if (header.length) { items.push([HEADER, L.mergeHeader, openHeader(), header.length]); }
    // Badge: open conflicts in red, otherwise the number of changed stretches.
    tabs.innerHTML = items.map(([k, label, openN, changed]) =>
      `${k === HEADER ? '<div class="tab-sep"></div>' : ''}<div class="tab${k === HEADER ? '' : ' code-tab'}${k === current ? ' active' : ''}" data-tab="${esc(k)}">${esc(label)} <span class="tab-badge${openN ? ' has-error' : ''}">${openN || changed || ''}</span></div>`).join('');
    const total = openTotal();
    note.textContent = total ? fmt(L, 'mergeOpen', String(total)) : L.mergeNoneOpen;
    note.className = `note${total ? ' open' : ''}`;
  }

  function renderHeader(): void {
    headerPane.innerHTML = header.map(({ key, label, conflict, server, mine }) => {
      const srv = takeServer.get(key);
      return `
      <div class="tm1-merge-field">
        <h4>${esc(label)}${conflict && !decided.has(key) ? ` <span class="conflict">${esc(L.mergeConflict)}</span>` : ''}
          <label><input type="radio" name="hf-${esc(key)}" value="server"${srv ? ' checked' : ''}>${esc(L.mergeServer)}</label>
          <label><input type="radio" name="hf-${esc(key)}" value="mine"${srv ? '' : ' checked'}>${esc(L.mergeMine)}</label>
        </h4>
        <div class="tm1-merge-pair">
          <pre class="${srv ? 'chosen' : ''}">${esc(JSON.stringify(server, null, 2))}</pre>
          <pre class="${srv ? '' : 'chosen'}">${esc(JSON.stringify(mine, null, 2))}</pre>
        </div>
      </div>`;
    }).join('');
  }

  function refresh(): void {
    paint();
    renderTabs();
  }

  function show(k: string): void {
    current = k;
    const s = byKey.get(k);
    panes.hidden = !s;
    headerPane.hidden = !!s;
    if (!s) { renderHeader(); } else {
      left.setModel(s.server);
      mid.setModel(s.result);
      right.setModel(s.mine);
    }
    refresh();
    if (s) {
      const first = s.blocks.find(b => isOpen(s, b)) ?? s.blocks[0];
      // After the padding exists, so the other panes follow to the same row.
      if (first) { mid.revealLineInCenter(rangeOf(s, first).startLineNumber); }
    }
  }

  // ── Coupled scrolling: the panes are aligned, so one offset fits all ──
  let syncing = false;
  const couple = (from: monaco.editor.IStandaloneCodeEditor, others: monaco.editor.IStandaloneCodeEditor[]): monaco.IDisposable =>
    from.onDidScrollChange(e => {
      if (syncing) { return; }
      syncing = true;
      try { others.forEach(o => { o.setScrollTop(e.scrollTop); o.setScrollLeft(e.scrollLeft); }); } finally { syncing = false; }
    });
  const subs: monaco.IDisposable[] = [
    couple(mid, [left, right]),
    couple(left, [mid, right]),
    couple(right, [mid, left]),
    mid.onMouseDown(e => {
      const s = sec();
      if (e.target.type === monaco.editor.MouseTargetType.GUTTER_VIEW_ZONE) { zoneArrows.get(e.target.detail.viewZoneId)?.(); return; }
      if (!s || e.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) { return; }
      const line = e.target.position?.lineNumber;
      const b = s.blocks.find(x => !rangeOf(s, x).isEmpty() && rangeOf(s, x).startLineNumber === line);
      if (b) { take(s, b, 'theirs'); }
    }),
    right.onMouseDown(e => {
      const s = sec();
      if (e.target.type === monaco.editor.MouseTargetType.GUTTER_VIEW_ZONE) { zoneArrows.get(e.target.detail.viewZoneId)?.(); return; }
      if (!s || e.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) { return; }
      const line = e.target.position?.lineNumber;
      const b = s.blocks.find(x => x.chunk.mine.length > 0 && mineArrowLine(s, x) === line);
      if (b) { take(s, b, 'mine'); }
    }),
  ];
  let repaint: ReturnType<typeof setTimeout> | undefined;
  for (const s of sections) {
    subs.push(s.result.onDidChangeContent(e => {
      if (e.isUndoing || e.isRedoing) { onUndoRedo(s, e); } else if (!e.isFlush) { s.redo = []; }
      if (repaint) { clearTimeout(repaint); }
      repaint = setTimeout(refresh, 150);
    }));
  }

  function close(): void {
    if (repaint) { clearTimeout(repaint); }
    subs.forEach(d => d.dispose());
    [left, mid, right].forEach(e => e.dispose());
    sections.forEach(s => { s.server.dispose(); s.mine.dispose(); s.result.dispose(); });
    backdrop.remove();
    open = false;
    previouslyFocused?.focus?.();
  }

  async function apply(save: boolean): Promise<void> {
    const n = openTotal();
    if (n > 0 && !await askConfirm({ message: fmt(L, 'mergeOpenConfirm', String(n)), confirmLabel: save ? L.mergeApplySave : L.mergeApply, cancelLabel: L.mergeCancel })) { return; }
    const result = Object.fromEntries(sections.map(s => [s.key, s.result.getValue().replace(/\r?\n$/, '').split(/\r?\n/).join(eol)]));
    const serverFields = new Set(header.filter(h => takeServer.get(h.key)).map(h => h.key));
    close();
    spec.onApply(result, serverFields, save);
  }

  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const tab = t.closest('[data-tab]') as HTMLElement | null;
    if (tab) { show(tab.dataset.tab ?? HEADER); return; }
    const act = (t.closest('[data-act]') as HTMLElement | null)?.dataset.act;
    if (act === 'cancel') { close(); } else if (act === 'apply' || act === 'save') { void apply(act === 'save'); }
  });
  headerPane.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    const f = t.name.replace(/^hf-/, '');
    takeServer.set(f, t.value === 'server');
    decided.add(f);
    renderHeader();
    renderTabs();
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });

  // Start where a decision is waiting: the first open conflict, else the first change.
  const firstOpen = sections.find(s => openIn(s) > 0);
  show(firstOpen?.key ?? (openHeader() ? HEADER : sections.find(s => s.blocks.length > 0)?.key ?? (header.length ? HEADER : current)));
  mid.focus();
}
