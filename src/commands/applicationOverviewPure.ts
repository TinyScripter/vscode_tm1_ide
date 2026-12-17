// src/commands/applicationOverviewPure.ts
// Applications overview: rows/KPIs from the walked tree, plus the workbook scan
// (which cubes and dimensions a Perspectives/PAx workbook names in its formulas).
import { zipEntries } from '../utils/zipEntries';
import type { AppTreeEntry } from '../tm1Rest/applicationsApi';
import { normalizeElementName } from '../utils/tm1ElementName';
import type { KpiValue, OverviewRow } from '../webviews/objectOverview/overviewTypes';

// Which argument names the object, and what kind it is. TM1RPTVIEW writes
// `Server:Cube:ViewId`; the cube is still the part after the first colon.
// The write functions take the value first: DBS/DBSW/DBSS(value, cube, …),
// DBSA(value, dimension, element, attribute). DBRA reads an element
// attribute: its first argument is the dimension (IBM docs, 2026-09-27).
const OBJECT_ARG: Record<string, { arg: number; kind: 'cube' | 'dimension' }> = {};
for (const f of ['DBRW', 'DBR', 'TM1RPTVIEW', 'VIEW']) { OBJECT_ARG[f] = { arg: 0, kind: 'cube' }; }
for (const f of ['DBS', 'DBSW', 'DBSS']) { OBJECT_ARG[f] = { arg: 1, kind: 'cube' }; }
OBJECT_ARG.DBSA = { arg: 1, kind: 'dimension' };
for (const f of ['DBRA', 'SUBNM', 'DIMNM', 'DIMIX', 'DIMSIZ', 'ELLEV', 'ELPAR', 'ELPARN', 'ELCOMP', 'ELCOMPN',
  'ELISANC', 'ELISCOMP', 'ELISPAR', 'ELWEIGHT', 'ELDTYPE', 'ATTRS', 'ATTRN', 'TM1RPTTITLE']) { OBJECT_ARG[f] = { arg: 0, kind: 'dimension' }; }
// Active forms: TM1RPTROW(view, "Srv:Dim", …).
OBJECT_ARG.TM1RPTROW = { arg: 1, kind: 'dimension' };

// The object argument is rarely a literal: of ~118,000 calls in 126 workbooks
// (2026-12-11) 3 were `"Srv:Cube"`, ~96,000 a cell reference or defined name
// (`DBRW($B$1,…)`, `DBRW(SERVER_CUBE,…)`) and ~23,000 a concatenation
// (`$B$1&":"&$C$1`). References are read through the workbook's cached cell
// values (`Resolve`); what still cannot be evaluated names nothing checkable.
const FUNC_RE = new RegExp(`(?<![A-Za-z0-9_.])(?:_xll\\.)?(${Object.keys(OBJECT_ARG).join('|')})\\(`, 'gi');

/** Cached string value behind a cell reference or defined name on `sheet`; undefined = unknown. */
export type Resolve = (sheet: string, token: string) => string | undefined;

/** Index of the quote closing the one at `i` (`"` text or `'` sheet name; doubled = escaped), or the end. */
function closeQuote(s: string, i: number): number {
  const q = s[i];
  for (i++; i < s.length; i++) {
    if (s[i] === q) {
      if (s[i + 1] !== q) { return i; }
      i++;
    }
  }
  return i;
}

/** Split at top-level `&` (outside strings and parentheses). */
function splitConcat(expr: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === '"' || c === "'") { i = closeQuote(expr, i); continue; }
    if (c === '(') { depth++; } else if (c === ')') { depth--; } else if (c === '&' && depth === 0) { parts.push(expr.slice(start, i)); start = i + 1; }
  }
  parts.push(expr.slice(start));
  return parts;
}

/** Whether the first `(` closes at the last character (`(a)&(b)` does not). */
function wrapped(expr: string): boolean {
  if (!expr.startsWith('(')) { return false; }
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === '"' || c === "'") { i = closeQuote(expr, i); continue; }
    if (c === '(') { depth++; } else if (c === ')' && --depth === 0) { return i === expr.length - 1; }
  }
  return false;
}

/**
 * Value of an argument made of string literals, cell references, defined names,
 * parentheses and `&`. Anything else (a function call, arithmetic) is undefined.
 */
function evalArg(expr: string, sheet: string, resolve?: Resolve, depth = 0): string | undefined {
  const e = expr.trim();
  if (!e || depth > 8) { return undefined; }
  if (wrapped(e)) { return evalArg(e.slice(1, -1), sheet, resolve, depth + 1); }
  const parts = splitConcat(e);
  if (parts.length > 1) {
    let out = '';
    for (const p of parts) {
      const v = evalArg(p, sheet, resolve, depth + 1);
      if (v === undefined) { return undefined; }
      out += v;
    }
    return out;
  }
  const lit = /^"((?:[^"]|"")*)"$/.exec(e);
  if (lit) { return lit[1].replace(/""/g, '"'); }
  // Defined names may start with any letter, not only A-Z (e.g. an umlaut).
  return /^(?:'(?:[^']|'')+'!|[^'"!&(),;\s]+!)?[$\p{L}_\\][\p{L}\p{N}_.$]*$/u.test(e) ? resolve?.(sheet, e) : undefined;
}

/**
 * The raw text of the `n`-th argument (0-based) of the call whose `(` ends at
 * `from`. Excel escapes `"` as `""`; `,` and `;` both separate arguments (locale).
 */
function objectArg(formula: string, from: number, n: number): string | undefined {
  let depth = 0;
  let arg = 0;
  let start = from;
  for (let i = from; i < formula.length; i++) {
    const c = formula[i];
    // `'…'` is a quoted sheet name, which may hold a comma: `'A,B'!$B$1`.
    if (c === '"' || c === "'") { i = closeQuote(formula, i); continue; }
    if (c === '(') { depth++; continue; }
    const end = depth === 0 && (c === ',' || c === ';' || c === ')');
    if (c === ')' && depth > 0) { depth--; continue; }
    if (!end) { continue; }
    if (arg === n) { return formula.slice(start, i); }
    if (c === ')') { return undefined; }
    arg++;
    start = i + 1;
  }
  return undefined;
}

/** One object a formula names by string literal. */
export interface WorkbookRef {
  kind: 'cube' | 'dimension';
  server: string;
  name: string;
  /** Sheets whose formulas name it; a defined name counts under its own label. */
  sheets: string[];
}

/** A formula text (already XML-decoded) and where it sits. */
export interface FormulaAt { sheet: string; formula: string }

function decodeXml(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** Distinct literal references with the sheets they occur on. Exported for tests. */
export function scanFormulas(formulas: FormulaAt[], resolve?: Resolve): WorkbookRef[] {
  const args = new Set<string>();
  for (const { sheet, formula } of formulas) { collectArgs(formula, sheet, args); }
  return refsFromArgs(args, resolve);
}

/**
 * Object arguments of the formula's TM1 calls into `into`, as `kind \0 sheet \0 text`.
 * Thousands of calls share a handful of arguments (`$B$1`), so only those are kept.
 */
function collectArgs(formula: string, sheet: string, into: Set<string>): void {
  for (const m of formula.matchAll(FUNC_RE)) {
    const { arg, kind } = OBJECT_ARG[m[1].toUpperCase()];
    const text = objectArg(formula, m.index + m[0].length, arg);
    if (text === undefined) { continue; }
    const key = `${kind}\0${sheet}\0${text}`;
    // A slice of the formula would keep the whole sheet XML alive; copy the new key.
    if (!into.has(key)) { into.add(Buffer.from(key).toString()); }
  }
}

function refsFromArgs(args: Set<string>, resolve?: Resolve): WorkbookRef[] {
  const seen = new Map<string, WorkbookRef>();
  for (const a of args) {
    const [kind, sheet, text] = a.split('\0') as ['cube' | 'dimension', string, string];
    const literal = evalArg(text, sheet, resolve);
    if (literal === undefined) { continue; }
    const parts = literal.split(':');
    // No colon = name only (the workbook's default server).
    const [server, name] = parts.length > 1 ? [parts[0], parts[1]] : ['', parts[0]];
    if (!name.trim()) { continue; }
    const key = `${kind}|${normalizeElementName(server)}|${normalizeElementName(name)}`;
    const ref = seen.get(key) ?? { kind, server, name, sheets: [] };
    if (!ref.sheets.includes(sheet)) { ref.sheets.push(sheet); }
    seen.set(key, ref);
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Part path → visible sheet name. `sheet3.xml` is not the third tab: the name
 * comes from workbook.xml (`<sheet name r:id>`) via workbook.xml.rels.
 */
export function sheetNames(workbookXml: string, relsXml: string): Map<string, string> {
  const targetById = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]*)"/.exec(m[0])?.[1];
    const target = /\bTarget="([^"]*)"/.exec(m[0])?.[1];
    // Target is relative to xl/ ("worksheets/sheet1.xml") or absolute ("/xl/worksheets/sheet1.xml").
    if (id && target) { targetById.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`); }
  }
  const out = new Map<string, string>();
  for (const m of workbookXml.matchAll(/<sheet\b[^>]*>/g)) {
    const name = /\bname="([^"]*)"/.exec(m[0])?.[1];
    const rid = /\br:id="([^"]*)"/.exec(m[0])?.[1];
    const part = rid ? targetById.get(rid) : undefined;
    if (name !== undefined && part) { out.set(part, decodeXml(name)); }
  }
  return out;
}

/** Label for references found in defined names (no sheet of their own). */
export const DEFINED_NAMES = '(names)';

/** Unzip an .xlsx/.xlsm and scan its sheet formulas and defined names. `null` = not a workbook. */
export async function scanWorkbook(buf: Buffer): Promise<WorkbookRef[] | null> {
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) { return null; }
  // Synchronous from here on: the overview runs six scans in parallel, and a
  // scan that never yields holds one workbook's unpacked parts at a time.
  let zip: Map<string, () => Buffer> | null;
  try { zip = zipEntries(buf); } catch { return null; }
  if (!zip) { return null; }
  const files = zip;
  const read = (n: string) => files.get(n)?.().toString('utf8') ?? '';
  const workbookXml = read('xl/workbook.xml');
  const names = sheetNames(workbookXml, read('xl/_rels/workbook.xml.rels'));
  const args = new Set<string>();
  // Defined names: sheet-local (`localSheetId` = tab index) before global.
  const tabs = [...names.values()];
  const definedName = new Map<string, string>();
  for (const m of workbookXml.matchAll(/<definedName\b([^>]*)>([^<]*)<\/definedName>/g)) {
    const text = decodeXml(m[2]);
    collectArgs(text, DEFINED_NAMES, args);
    const name = /\bname="([^"]*)"/.exec(m[1])?.[1];
    const local = /\blocalSheetId="(\d+)"/.exec(m[1])?.[1];
    if (name) { definedName.set(`${local !== undefined ? tabs[Number(local)] ?? '' : ''}|${decodeXml(name).toUpperCase()}`, text); }
  }
  const strings = sharedStrings(read('xl/sharedStrings.xml'));
  // Text cells only, taken while the sheet's XML is at hand: the XML itself is
  // dropped after each sheet.
  const cellsBySheet = new Map<string, Map<string, string>>();
  // Tab order first (the map keeps workbook.xml order), then any sheet part
  // the workbook does not list.
  const parts = [...names.keys(), ...[...files.keys()].filter(n => !names.has(n))];
  for (const part of parts) {
    if (!/^xl\/worksheets\/sheet\d+\.xml$/.test(part)) { continue; }
    const sheet = names.get(part) ?? part.replace(/^.*\//, '');
    const xml = read(part);
    cellsBySheet.set(sheet, stringCells(xml, strings));
    // shortcut: a shared formula's text sits on its first cell only, so a
    // relative object reference is read for that cell; fine while the object
    // cell is absolute ($B$1), as in every workbook measured.
    for (const m of xml.matchAll(/<f(?:\s[^>]*)?>([^<]*)<\/f>/g)) {
      collectArgs(decodeXml(m[1]), sheet, args);
    }
  }
  const cell = (sheet: string, ref: string): string | undefined => cellsBySheet.get(sheet)?.get(ref);
  const visiting = new Set<string>();
  const resolve: Resolve = (sheet, token) => {
    const ref = /^(?:'((?:[^']|'')+)'!|([^'!]+)!)?\$?([A-Z]{1,3})\$?(\d+)$/i.exec(token);
    if (ref) { return cell(ref[1]?.replace(/''/g, "'") ?? ref[2] ?? sheet, `${ref[3].toUpperCase()}${ref[4]}`); }
    const key = token.toUpperCase();
    const text = definedName.get(`${sheet}|${key}`) ?? definedName.get(`|${key}`);
    if (text === undefined || visiting.has(key)) { return undefined; } // a name defined through itself
    visiting.add(key);
    // A name's own references carry their sheet, so the sheet passed on is moot.
    try { return evalArg(text, sheet, resolve); } finally { visiting.delete(key); }
  };
  return refsFromArgs(args, resolve);
}

/** `xl/sharedStrings.xml` → string by index; rich text runs joined, phonetic runs dropped. */
function sharedStrings(xml: string): string[] {
  return Array.from(xml.matchAll(/<si>([\s\S]*?)<\/si>/g), m =>
    decodeXml([...m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(t => t[1]).join('')));
}

/** Cached TEXT values of a sheet's cells by reference (`B1`); numbers and errors are no object names. */
function stringCells(xml: string, strings: string[]): Map<string, string> {
  const out = new Map<string, string>();
  // `(?<!\/)` skips an empty `<c …/>`, which would otherwise swallow the next cell.
  for (const m of xml.matchAll(/<c\b([^>]*)(?<!\/)>([\s\S]*?)<\/c>/g)) {
    const type = /\bt="([^"]*)"/.exec(m[1])?.[1];
    if (type !== 's' && type !== 'str' && type !== 'inlineStr') { continue; }
    const ref = /\br="([A-Z]+\d+)"/.exec(m[1])?.[1];
    if (!ref) { continue; }
    const v = type === 'inlineStr' ? /<t(?:\s[^>]*)?>([^<]*)<\/t>/.exec(m[2])?.[1] : /<v>([^<]*)<\/v>/.exec(m[2])?.[1];
    if (v === undefined) { continue; }
    out.set(ref, type === 's' ? strings[Number(v)] ?? '' : decodeXml(v));
  }
  return out;
}

/**
 * References the server cannot satisfy. Only names without a server prefix or
 * with THIS server's prefix are checked — another server's cubes cannot be
 * judged from here.
 */
export function missingRefs(refs: WorkbookRef[], serverName: string, cubes: Set<string>, dims: Set<string>): WorkbookRef[] {
  const own = normalizeElementName(serverName);
  return refs.filter(r =>
    (!r.server || normalizeElementName(r.server) === own)
    && !(r.kind === 'cube' ? cubes : dims).has(normalizeElementName(r.name)));
}

/** Other servers the references name, distinct, in first-seen spelling. */
export function foreignServers(refs: WorkbookRef[], serverName: string): string[] {
  const own = normalizeElementName(serverName);
  const out = new Map<string, string>();
  for (const r of refs) {
    const key = normalizeElementName(r.server);
    if (r.server && key !== own && !out.has(key)) { out.set(key, r.server); }
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

/** Badge text: the name, prefixed with a foreign server so it does not pass as ours. */
export function refLabel(r: WorkbookRef, serverName: string): string {
  return r.server && normalizeElementName(r.server) !== normalizeElementName(serverName) ? `${r.server}:${r.name}` : r.name;
}

/** Row id = full path; unique because entry IDs are unique per folder. */
export function appRowId(e: AppTreeEntry): string {
  return [...e.folderPath, e.id].join('/') + (e.isPrivate ? ' (private)' : '');
}

function isWorkbook(e: AppTreeEntry): boolean {
  return e.type === 'document' && /\.xls[xm]{1,2}(\.blob)?$/i.test(e.id);
}

function typeLabel(e: AppTreeEntry, t: (s: string) => string): string {
  switch (e.type) {
    case 'document':
      if (/\.xlsm(\.blob)?$/i.test(e.id)) { return t('Excel (macros)'); }
      return isWorkbook(e) ? t('Excel') : t('Document');
    case 'link': return t('Link');
    case 'viewRef': return t('View reference');
    case 'cubeRef': return t('Cube reference');
    case 'dimensionRef': return t('Dimension reference');
    case 'subsetRef': return t('Subset reference');
    case 'processRef': return t('Process reference');
    case 'choreRef': return t('Chore reference');
    default: return e.type;
  }
}

function targetLabel(e: AppTreeEntry): string {
  const tg = e.target ?? {};
  if (e.type === 'link') { return e.url ?? ''; }
  if (e.type === 'viewRef') { return tg.cubeName && tg.viewName ? `${tg.cubeName} › ${tg.viewName}` : ''; }
  return tg.cubeName ?? tg.dimensionName ?? tg.subsetName ?? tg.processName ?? tg.choreName ?? '';
}

/**
 * Base rows. Lazy cells (`cubes`, `dimensions`, `missing`, `servers`) start `null` for
 * workbooks; for every other entry they are final right away (`noValue`).
 */
export function buildAppRows(entries: AppTreeEntry[], t: (s: string) => string, noValue: string, formatBytes: (n: number) => string): OverviewRow[] {
  return entries.map((e) => {
    // Every document is scanned: extensionless ones are workbooks too (4 of
    // 112 on the test server). The zip header decides, not the name.
    const wb = e.type === 'document';
    const row: OverviewRow = {
      id: appRowId(e),
      isControl: false,
      cells: {
        name: e.name,
        folder: e.folderPath.join(' / '),
        type: typeLabel(e, t),
        private: e.isPrivate,
        size: e.size !== undefined ? formatBytes(e.size) : noValue,
        updated: e.lastUpdated ? e.lastUpdated.slice(0, 10) : noValue,
        target: targetLabel(e) || noValue,
        cubes: wb ? null : noValue,
        dimensions: wb ? null : noValue,
        missing: e.broken ? [t('target missing')] : (wb ? null : []),
        servers: wb ? null : [],
      },
    };
    if (e.size !== undefined) { (row.sortValues ??= {}).size = e.size; }
    // "Missing" sorts by count; documents get theirs with the lazy patch.
    if (!wb) { (row.sortValues ??= {}).missing = e.broken ? 1 : 0; }
    return row;
  });
}

/** Two years, the "stale" line of the KPI tile. */
const STALE_MS = 2 * 365 * 24 * 3600 * 1000;

/** `entries` includes the folders: they only count, they are no rows. */
export function buildAppKpis(entries: AppTreeEntry[], now: number, t: (s: string) => string, formatBytes: (n: number) => string): KpiValue[] {
  const docs = entries.filter(e => e.type === 'document');
  const bytes = docs.reduce((n, e) => n + (e.size ?? 0), 0);
  const stale = docs.filter(e => e.lastUpdated && now - Date.parse(e.lastUpdated) > STALE_MS).map(appRowId);
  const broken = entries.filter(e => e.broken).map(appRowId);
  // One tile per kind actually present, largest first: a server with no links
  // shows no "0 links" tile.
  const byType = new Map<string, string[]>();
  for (const e of entries) {
    if (e.type === 'folder') { continue; }
    const label = typeLabel(e, t);
    byType.set(label, [...(byType.get(label) ?? []), appRowId(e)]);
  }
  const typeTiles = [...byType].sort((a, b) => b[1].length - a[1].length)
    .map(([label, ids]) => ({ key: `type:${label}`, label, value: String(ids.length), rowIds: ids }));
  return [
    { key: 'folders', label: t('Folders'), value: String(entries.filter(e => e.type === 'folder').length) },
    ...typeTiles,
    { key: 'size', label: t('Σ size'), value: formatBytes(bytes) },
    { key: 'stale', label: t('Unchanged > 2 years'), value: String(stale.length), rowIds: stale },
    { key: 'broken', label: t('References without target'), value: String(broken.length), rowIds: broken },
  ];
}
