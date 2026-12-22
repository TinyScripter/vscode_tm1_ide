// Pure, vscode-free parser for the axis structure of an MDX SELECT. Shared by
// every helper that has to rewrite a single axis without disturbing the rest of
// the statement (`nonEmptyAxisPure`, `dimensionPropertiesPure`).
//
// The scanner is bracket-, escape-, string- and comment-aware: it splits on
// top-level commas only and stops at the top-level FROM keyword, so nested sets,
// member names containing commas, sub-selects (`FROM (SELECT … )`), string
// literals and comments don't trip it up.

export interface ParsedSelect {
  /** Text up to and including the `SELECT` keyword. */
  pre: string;
  /** Top-level comma-split axis segments (commas not included). */
  segments: string[];
  /** Text from the top-level `FROM` keyword onward (or '' if none). */
  post: string;
}

export interface AxisRef {
  /**
   * `rows` / `cols` for the two axes the cube viewer can address, `null` for
   * anything beyond them (`ON 2`, `ON 3`, …) — a view may have more axes than
   * the viewer renders.
   */
  kind: 'rows' | 'cols' | null;
  /** Numeric axis ordinal: COLUMNS = 0, ROWS = 1, `ON <n>` = n. */
  index: number;
}

function _isFromAt(mdx: string, i: number): boolean {
  if (mdx.substr(i, 4).toUpperCase() !== 'FROM') { return false; }
  const prev = i > 0 ? mdx[i - 1] : ' ';
  const next = i + 4 < mdx.length ? mdx[i + 4] : ' ';
  return !/[A-Za-z0-9_]/.test(prev) && !/[A-Za-z0-9_]/.test(next);
}

/**
 * End (exclusive) of the opaque run that starts at `i` — a bracketed name, a
 * double-quoted string or a comment — or `i` itself when none starts there.
 * Nothing inside such a run is statement text: `[Selected]` holds no SELECT,
 * `-- a, b` no axis separator, `// FROM here` no FROM (all three split the
 * statement in the wrong place until 2026-11-21; both servers accept the three
 * comment forms). `singleQuotes` adds the quoted definition of
 * `WITH MEMBER … AS '…'`, which only occurs before the SELECT.
 */
export function opaqueEnd(text: string, i: number, singleQuotes = false): number {
  const c = text[i];
  if (c === '[') {
    const close = closingBracket(text, i);
    return close < 0 ? text.length : close + 1;
  }
  if (c === '"' || (singleQuotes && c === "'")) {
    const close = text.indexOf(c, i + 1);
    return close < 0 ? text.length : close + 1;
  }
  if ((c === '-' && text[i + 1] === '-') || (c === '/' && text[i + 1] === '/')) {
    const nl = text.indexOf('\n', i);
    return nl < 0 ? text.length : nl;
  }
  if (c === '/' && text[i + 1] === '*') {
    const close = text.indexOf('*/', i + 2);
    return close < 0 ? text.length : close + 2;
  }
  return i;
}

/**
 * Split on `sep` at bracket depth 0; `end` is where the scan stopped.
 *
 * `sep` is a single character because the two separators this scanner has to
 * know about are both one — `,` between axis segments and `*` between the
 * crossjoin factors of one axis (`axisFactorsPure`).
 */
function _scan(text: string, start: number, stopAtFrom: boolean, sep = ','): { segments: string[]; end: number } {
  const segments: string[] = [];
  let depth = 0, cur = '', i = start;
  for (; i < text.length; i++) {
    const opaque = opaqueEnd(text, i);
    if (opaque > i) { cur += text.substring(i, opaque); i = opaque - 1; continue; }
    const c = text[i];
    if (c === '{' || c === '(') { depth++; cur += c; continue; }
    if (c === '}' || c === ')') { depth--; cur += c; continue; }
    if (depth === 0) {
      if (c === sep) { segments.push(cur); cur = ''; continue; }
      if (stopAtFrom && (c === 'F' || c === 'f') && _isFromAt(text, i)) { break; }
    }
    cur += c;
  }
  segments.push(cur);
  return { segments, end: i };
}

/** Index of the `]` that closes the name opened at `open`, or -1. `]]` is MDX's escape for a literal `]`. */
export function closingBracket(text: string, open: number): number {
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] !== ']') { continue; }
    if (text[i + 1] === ']') { i++; continue; }
    return i;
  }
  return -1;
}

/** Index of the SELECT keyword — not of the letters inside a name, string or comment. */
function _selectAt(mdx: string): number {
  for (let i = 0; i < mdx.length; i++) {
    const opaque = opaqueEnd(mdx, i, true);
    if (opaque > i) { i = opaque - 1; continue; }
    if ((mdx[i] === 'S' || mdx[i] === 's') && mdx.substr(i, 6).toUpperCase() === 'SELECT'
      && !/[A-Za-z0-9_]/.test(mdx[i - 1] ?? ' ') && !/[A-Za-z0-9_]/.test(mdx[i + 6] ?? ' ')) {
      return i;
    }
  }
  return -1;
}

/** Split an MDX statement into `SELECT` head, axis segments and `FROM` tail. */
export function parseSelect(mdx: string): ParsedSelect | null {
  const selectIdx = _selectAt(mdx);
  if (selectIdx < 0) { return null; }
  const start = selectIdx + 6;
  const { segments, end } = _scan(mdx, start, true);
  return { pre: mdx.substring(0, start), segments, post: mdx.substring(end) };
}

/**
 * Split an MDX fragment on its top-level commas — `join(',')` on the result
 * reproduces the input verbatim.
 */
export function splitTopLevelCommas(text: string): string[] {
  return _scan(text, 0, false).segments;
}

/**
 * Split an MDX fragment on its top-level `*` — the infix crossjoin. Same
 * bracket/escape/string awareness as the comma split, so a `*` inside an
 * element name or a string literal stays put.
 */
export function splitTopLevelStars(text: string): string[] {
  return _scan(text, 0, false, '*').segments;
}

/** Which axis a segment targets, or null if it carries no trailing `ON …`. */
export function axisOf(segment: string): AxisRef | null {
  const m = segment.trim().match(/\bON\s+(ROWS|COLUMNS|\d+)\s*$/i);
  if (!m) { return null; }
  const id = m[1].toUpperCase();
  if (id === 'ROWS') { return { kind: 'rows', index: 1 }; }
  if (id === 'COLUMNS') { return { kind: 'cols', index: 0 }; }
  const index = Number(id);
  if (index === 0) { return { kind: 'cols', index }; }
  if (index === 1) { return { kind: 'rows', index }; }
  return { kind: null, index };
}

export interface AxisGroup {
  /** Segment text, commas included; `join(',')` over all groups is lossless. */
  text: string;
  /** Axis ordinal, or null for a trailing fragment that carries no `ON …`. */
  index: number | null;
}

/**
 * Regroup the raw comma-split segments into one entry per axis. A clause with
 * several dimensions puts top-level commas *inside* an axis segment, so the raw
 * split alone would tear an axis apart: everything up to and including the
 * segment that carries the `ON <axis>` belongs together.
 */
export function groupByAxis(segments: string[]): AxisGroup[] {
  const groups: AxisGroup[] = [];
  let buf: string[] = [];
  for (const seg of segments) {
    buf.push(seg);
    const axis = axisOf(seg);
    if (axis) {
      groups.push({ text: buf.join(','), index: axis.index });
      buf = [];
    }
  }
  if (buf.length) { groups.push({ text: buf.join(','), index: null }); }
  return groups;
}
