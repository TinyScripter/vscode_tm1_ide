/**
 * "Unfold titles": move the remaining context (title) dimensions onto one axis
 * in a single step — the arithmetic and the set expressions, no DOM, no vscode.
 * Consumer: `titleUnfold.ts`.
 *
 * Three ways to say WHAT lands on the axis per dimension:
 *  - `selection`   — the dimension's curated subset (▼ filter / a saved
 *                    view's title subset) if it has one, else the single
 *                    member shown in the title dropdown.
 *  - `leavesUnder` — the level-0 descendants of that same selection. The
 *                    rows then add up to what the title showed before (for
 *                    plain consolidations).
 *  - `allLeaves`   — every level-0 element of the hierarchy.
 *
 * Everything but an explicit name list travels as an EXPRESSION, so an axis of
 * any size is never enumerated into a member list (the host caps name lists).
 */

import { buildAxisSetMdx } from '../../cubeViewer/axisMdxPure';
import { hierMdxRef, memberMdxRef } from '../../utils/hierKeyPure';
import type { DimSelection } from './protocol';

export type UnfoldMode = 'selection' | 'leavesUnder' | 'allLeaves';
export type UnfoldTarget = 'rows' | 'cols';

/**
 * Above this many cells (rows × columns, nominal) without empty suppression
 * the dialog recommends switching it on. Same figure as the host's
 * `viewSizeGuard` TUPLE_LIMIT. A recommendation only: the user decides.
 */
export const UNFOLD_SUPPRESS_SUGGESTED_ABOVE = 5_000_000;

/**
 * Above this many cells the dialog warns even with suppression, as TM1 still
 * has to walk the cross join to find the populated tuples. A warning only: on
 * a sparse cube far larger nominal sizes run fine (over 9 billion cells
 * measured on a live server).
 */
export const UNFOLD_WARN_ABOVE = 1_000_000_000;

/** The level-0 members of a set, each once. */
function _leavesOf(set: string): string {
  return `{DISTINCT(TM1FILTERBYLEVEL(TM1DRILLDOWNMEMBER(${set}, ALL, RECURSIVE), 0))}`;
}

/** Every level-0 element of the hierarchy behind `dim`. */
export function allLeavesExpr(dim: string): string {
  return `{TM1FILTERBYLEVEL({TM1SUBSETALL(${hierMdxRef(dim)})}, 0)}`;
}

/**
 * The axis selection one title dimension gets, or `null` when there is nothing
 * to put on the axis (no curated subset and no title member).
 *
 * @param current the dimension's selection as the viewer holds it (▼ filter or
 *                a restored title subset), `undefined` for none.
 * @param member  the member the title dropdown shows.
 */
export function unfoldSelectionFor(
  dim: string, mode: UnfoldMode, current: DimSelection | undefined, member: string | undefined,
): DimSelection | null {
  if (mode === 'allLeaves' || (mode === 'leavesUnder' && current?.kind === 'all')) {
    return { kind: 'expression', expression: allLeavesExpr(dim) };
  }
  const hasNames = current?.kind === 'elements' && current.names.length > 0;
  const usable = current && (current.kind !== 'elements' || hasNames) ? current : undefined;
  if (mode === 'selection') {
    if (usable?.kind === 'elements') { return { kind: 'elements', names: [...usable.names] }; }
    if (usable) {
      const expression = buildAxisSetMdx(dim, usable);
      return expression ? { kind: 'expression', expression } : null;
    }
    return member ? { kind: 'elements', names: [member] } : null;
  }
  // leavesUnder
  const base = usable ? buildAxisSetMdx(dim, usable) : (member ? `{${memberMdxRef(dim, member)}}` : null);
  return base ? { kind: 'expression', expression: _leavesOf(base) } : null;
}

/** Member count known without asking the server, else `null`. */
export function localCount(sel: DimSelection): number | null {
  if (sel.kind === 'elements') { return sel.names.length; }
  if (sel.kind === 'consolidation') { return 1; }
  return null;
}

/** Product that saturates instead of drifting into an imprecise float. */
function _mul(a: number, b: number): number {
  if (a === 0 || b === 0) { return 0; }
  return a > Number.MAX_SAFE_INTEGER / b ? Number.MAX_SAFE_INTEGER : a * b;
}

export interface UnfoldEstimate {
  /** Row tuples after the move, `null` when any factor is unknown. */
  rows: number | null;
  cols: number | null;
  /** rows × cols, `null` when unknown. */
  cells: number | null;
  /** Large and unsuppressed: recommend suppression. Never blocks. */
  suggestSuppression: boolean;
  /** Very large, suppressed or not: warn. Never blocks. */
  veryLarge: boolean;
}

/**
 * Nominal size after the move: the target axis is multiplied by the member
 * count of every moved dimension (each one contributed exactly one member as a
 * title). An upper bound — suppression can only shrink it.
 *
 * @param counts one entry per moved dimension; `null` = not (yet) known.
 */
export function estimateUnfold(
  rowsNow: number | null, colsNow: number | null, target: UnfoldTarget,
  counts: ReadonlyArray<number | null>, suppress: boolean,
): UnfoldEstimate {
  let factor: number | null = 1;
  for (const c of counts) {
    if (c === null || factor === null) { factor = null; continue; }
    factor = _mul(factor, c);
  }
  const grow = (n: number | null): number | null => (n === null || factor === null ? null : _mul(n, factor));
  const rows = target === 'rows' ? grow(rowsNow) : rowsNow;
  const cols = target === 'cols' ? grow(colsNow) : colsNow;
  const cells = rows === null || cols === null ? null : _mul(rows, cols);
  return {
    rows, cols, cells,
    suggestSuppression: cells !== null && cells > UNFOLD_SUPPRESS_SUGGESTED_ABOVE && !suppress,
    veryLarge: cells !== null && cells > UNFOLD_WARN_ABOVE,
  };
}

export interface UnfoldAxes { rowDims: string[]; colDims: string[]; titleDims: string[] }

/**
 * Move `dims` (title keys) to the end of the target axis, in the order they
 * have in the title zone. Keys that are not titles are ignored.
 */
export function computeUnfoldAxes(axes: UnfoldAxes, dims: readonly string[], target: UnfoldTarget): UnfoldAxes {
  const moving = axes.titleDims.filter((d) => dims.includes(d));
  const titleDims = axes.titleDims.filter((d) => !moving.includes(d));
  return target === 'rows'
    ? { rowDims: [...axes.rowDims, ...moving], colDims: [...axes.colDims], titleDims }
    : { rowDims: [...axes.rowDims], colDims: [...axes.colDims, ...moving], titleDims };
}
