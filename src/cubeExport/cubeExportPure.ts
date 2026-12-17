// Cube export to a text file (the Architect "Export as text data" job): one
// line per cell, the cube's dimensions as columns, the value last. Pure — the
// host pages the cellset and writes the file, the webview only collects the
// choices.
//
// Why one axis: all dimensions crossjoined on axis 0 give exactly one cell per
// tuple, with cell and tuple sharing the same ordinal — so a page of tuples and
// the page of cells with the same $skip/$top line up row by row. Measured
// 2026-12-07 on 11.8 (2.3 million cells, 11 dimensions: POST 7-10 s, 10 000
// cells per page in about 150 ms, flat also at $skip=2 320 000; the whole
// export to file about 50 s) and on v12.
import { escapeMdx } from '../utils/odataKey';
import { csvLine } from '../utils/csvLine';
import type { DimElementSelection } from '../webviewClient/dimensionBrowser/protocol';

/**
 * How the elements of one dimension are chosen. `hier` is the dimension's
 * default hierarchy: a dimension need not have a same-named one (v12 rejects
 * `[D].[D]` there with 400, v11 accepted it — measured 2026-12-07).
 */
export type DimPick = {
  dim: string; hier: string;
  /** Alias attribute written instead of the element name; '' = element name. */
  alias?: string;
} & (
  | { mode: 'leaves' }
  | { mode: 'list'; elements: string[] }
  /** A set expression as the dimension browser hands it back (subset, filter, MDX). */
  | { mode: 'expression'; expression: string });

export interface ExportFilters {
  /** NON EMPTY on the axis: zero and empty cells never leave the server. */
  skipZero: boolean;
  /** Level-0 filter on every set, so consolidated tuples are never asked for. */
  skipConsolidated: boolean;
  /** Dropped per cell by the host (`RuleDerived`), so the server count is an upper bound. */
  skipRuleDerived: boolean;
}

function setFor(p: DimPick): string {
  const h = `[${escapeMdx(p.dim)}].[${escapeMdx(p.hier)}]`;
  switch (p.mode) {
    case 'leaves': return `{TM1FILTERBYLEVEL({TM1SUBSETALL(${h})},0)}`;
    case 'list': return `{${p.elements.map(e => `${h}.[${escapeMdx(e)}]`).join(',')}}`;
    case 'expression': return `{${p.expression}}`;
  }
}

/** The set one dimension contributes, with the level-0 filter when consolidations are skipped. */
export function pickSet(p: DimPick, f: ExportFilters): string {
  const s = setFor(p);
  return f.skipConsolidated && p.mode !== 'leaves' ? `{TM1FILTERBYLEVEL(${s},0)}` : s;
}

/** The MDX for the whole export: every dimension in cube order, crossjoined on axis 0. */
export function buildExportMdx(cube: string, picks: DimPick[], f: ExportFilters): string {
  const sets = picks.map(p => pickSet(p, f));
  return `SELECT ${f.skipZero ? 'NON EMPTY ' : ''}${sets.join(' * ')} ON 0 FROM [${escapeMdx(cube)}]`;
}

/** A cell as the cellset page returns it. */
export interface ExportCell {
  Value: string | number | null;
  RuleDerived?: boolean;
}

export function keepCell(c: ExportCell, f: ExportFilters): boolean {
  if (f.skipRuleDerived && c.RuleDerived === true) { return false; }
  // NON EMPTY already drops these server-side; a string cell holding '' can still slip through.
  if (f.skipZero && (c.Value === null || c.Value === '' || c.Value === 0)) { return false; }
  return true;
}

/**
 * One output line without the line break. Numbers in JavaScript notation
 * (point as decimal mark, no grouping).
 * shortcut: very large or tiny numbers come out in exponent form (1e-7); switch to a fixed format if a consumer chokes on it.
 */
export function formatLine(members: string[], value: ExportCell['Value'], sep: string): string {
  const v = value === null ? '' : String(value);
  return csvLine([...members, v], sep);
}

/** A tuple member as the cellset page returns it; `Attributes` only holds the aliases asked for. */
export interface ExportMember { Name: string; Attributes?: Record<string, string | null> }

/** The column text of one member: its alias value when the dimension writes an alias, else its name. */
export function memberLabel(m: ExportMember, alias: string | undefined): string {
  // An empty alias value already falls back to the name on the server (11.8 and v12, 2026-12-11).
  return (alias && m.Attributes?.[alias]) || m.Name;
}

/** What the dimension browser applied, as a pick of this export. No elements = back to all leaves. */
export function pickFromSelection(dim: string, hier: string, sel: DimElementSelection, alias: string): DimPick {
  const base = { dim, hier, alias };
  switch (sel.kind) {
    case 'elements': return sel.names.length ? { ...base, mode: 'list', elements: sel.names } : { ...base, mode: 'leaves' };
    case 'consolidation': return { ...base, mode: 'list', elements: [sel.name] };
    case 'all': return { ...base, mode: 'expression', expression: `TM1SUBSETALL([${escapeMdx(dim)}].[${escapeMdx(hier)}])` };
    case 'expression': return { ...base, mode: 'expression', expression: sel.expression };
  }
}

/**
 * `$select` of the tuple members: the name plus the aliases some dimension
 * writes. A path segment cannot carry a space or `&` (`Attributes/A%20B` is
 * 400 Code 278 on 11.8 and v12, 2026-12-11, encoded or not), so any such name
 * asks for all attributes instead, which costs payload but works.
 */
export function memberSelect(picks: DimPick[]): string {
  const aliases = [...new Set(picks.map(p => p.alias).filter((a): a is string => !!a))];
  if (!aliases.length) { return 'Name'; }
  return aliases.every(a => /^[A-Za-z_][A-Za-z0-9_]*$/.test(a))
    ? ['Name', ...aliases.map(a => `Attributes/${a}`)].join(',')
    : 'Name,Attributes';
}
