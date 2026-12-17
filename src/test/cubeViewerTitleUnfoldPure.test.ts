import { describe, it, expect } from 'vitest';
import {
  allLeavesExpr, computeUnfoldAxes, estimateUnfold, localCount, unfoldSelectionFor,
  UNFOLD_SUPPRESS_SUGGESTED_ABOVE, UNFOLD_WARN_ABOVE,
} from '../webviewClient/cubeViewerMonaco/titleUnfoldPure';
import { buildPivotedMdx } from '../webviewClient/cubeViewerMonaco/mdxPivotPure';

describe('unfoldSelectionFor — current selection', () => {
  it('takes the whole curated subset, not only the member shown', () => {
    expect(unfoldSelectionFor('Region', 'selection', { kind: 'elements', names: ['N', 'S'] }, 'N'))
      .toEqual({ kind: 'elements', names: ['N', 'S'] });
  });

  it('without a subset: the single title member', () => {
    expect(unfoldSelectionFor('Region', 'selection', undefined, 'Total')).toEqual({ kind: 'elements', names: ['Total'] });
  });

  it('an empty name list counts as no subset', () => {
    expect(unfoldSelectionFor('Region', 'selection', { kind: 'elements', names: [] }, 'Total'))
      .toEqual({ kind: 'elements', names: ['Total'] });
  });

  it('a whole-dimension or expression subset travels as an expression, never as names', () => {
    expect(unfoldSelectionFor('Region', 'selection', { kind: 'all' }, 'Total'))
      .toEqual({ kind: 'expression', expression: '{TM1SUBSETALL([Region].[Region])}' });
    expect(unfoldSelectionFor('Region', 'selection', { kind: 'expression', expression: '{X}' }, 'Total'))
      .toEqual({ kind: 'expression', expression: '{X}' });
  });

  it('nothing to put on the axis → null', () => {
    expect(unfoldSelectionFor('Region', 'selection', undefined, undefined)).toBeNull();
    expect(unfoldSelectionFor('Region', 'leavesUnder', undefined, undefined)).toBeNull();
  });
});

describe('unfoldSelectionFor — N elements', () => {
  it('under the title member: level-0 descendants, each once', () => {
    expect(unfoldSelectionFor('Region', 'leavesUnder', undefined, 'Total')).toEqual({
      kind: 'expression',
      expression: '{DISTINCT(TM1FILTERBYLEVEL(TM1DRILLDOWNMEMBER({[Region].[Region].[Total]}, ALL, RECURSIVE), 0))}',
    });
  });

  it('under a curated subset: the subset is the base', () => {
    const sel = unfoldSelectionFor('Region', 'leavesUnder', { kind: 'elements', names: ['N', 'S'] }, 'N');
    expect(sel).toEqual({
      kind: 'expression',
      expression: '{DISTINCT(TM1FILTERBYLEVEL(TM1DRILLDOWNMEMBER({[Region].[Region].[N], [Region].[Region].[S]}, ALL, RECURSIVE), 0))}',
    });
  });

  it('under a whole-dimension selection: simply all N elements', () => {
    expect(unfoldSelectionFor('Region', 'leavesUnder', { kind: 'all' }, 'Total'))
      .toEqual({ kind: 'expression', expression: allLeavesExpr('Region') });
  });

  it('all N elements ignore selection and member, and address the hierarchy', () => {
    expect(unfoldSelectionFor('Region:Alt', 'allLeaves', undefined, undefined)).toEqual({
      kind: 'expression', expression: '{TM1FILTERBYLEVEL({TM1SUBSETALL([Region].[Alt])}, 0)}',
    });
  });

  it('escapes a closing bracket in names', () => {
    const sel = unfoldSelectionFor('Re]gion', 'leavesUnder', undefined, 'a]b');
    expect(sel).toEqual({
      kind: 'expression',
      expression: '{DISTINCT(TM1FILTERBYLEVEL(TM1DRILLDOWNMEMBER({[Re]]gion].[Re]]gion].[a]]b]}, ALL, RECURSIVE), 0))}',
    });
  });
});

describe('localCount', () => {
  it('knows name lists and single consolidations, nothing else', () => {
    expect(localCount({ kind: 'elements', names: ['a', 'b', 'c'] })).toBe(3);
    expect(localCount({ kind: 'consolidation', name: 'x' })).toBe(1);
    expect(localCount({ kind: 'expression', expression: '{X}' })).toBeNull();
    expect(localCount({ kind: 'all' })).toBeNull();
  });
});

describe('estimateUnfold', () => {
  const quiet = { suggestSuppression: false, veryLarge: false };

  it('multiplies only the target axis', () => {
    expect(estimateUnfold(10, 4, 'rows', [3, 5], false)).toEqual({ rows: 150, cols: 4, cells: 600, ...quiet });
    expect(estimateUnfold(10, 4, 'cols', [3, 5], false)).toEqual({ rows: 10, cols: 60, cells: 600, ...quiet });
  });

  it('one unknown count makes the size unknown, without any hint', () => {
    expect(estimateUnfold(10, 4, 'rows', [3, null], false)).toEqual({ rows: null, cols: 4, cells: null, ...quiet });
    expect(estimateUnfold(null, 4, 'rows', [3], false).cells).toBeNull();
  });

  it('above the suppression threshold: recommends suppression while it is off', () => {
    const n = UNFOLD_SUPPRESS_SUGGESTED_ABOVE + 1;
    expect(estimateUnfold(1, 1, 'rows', [n], false).suggestSuppression).toBe(true);
    expect(estimateUnfold(1, 1, 'rows', [n], true).suggestSuppression).toBe(false);
    expect(estimateUnfold(1, 1, 'rows', [UNFOLD_SUPPRESS_SUGGESTED_ABOVE], false).suggestSuppression).toBe(false);
  });

  it('above the warning threshold: warns, suppressed or not', () => {
    // Over 9 billion nominal cells ran fine on a sparse live cube: a warning, no block.
    const e = estimateUnfold(1000, 1000, 'rows', [9001], true);
    expect(e).toMatchObject({ cells: 9_001_000_000, veryLarge: true, suggestSuppression: false });
    expect(estimateUnfold(1000, 1000, 'rows', [9001], false)).toMatchObject({ veryLarge: true, suggestSuppression: true });
    expect(estimateUnfold(1, 1, 'rows', [UNFOLD_WARN_ABOVE], true).veryLarge).toBe(false);
  });

  it('saturates instead of overflowing', () => {
    const e = estimateUnfold(1e6, 1e6, 'rows', [1e6, 1e6, 1e6], true);
    expect(e.cells).toBe(Number.MAX_SAFE_INTEGER);
    expect(e.veryLarge).toBe(true);
  });

  it('no dimension chosen: the grid as it is', () => {
    expect(estimateUnfold(7, 3, 'rows', [], false)).toEqual({ rows: 7, cols: 3, cells: 21, ...quiet });
  });
});

describe('computeUnfoldAxes', () => {
  const axes = { rowDims: ['A'], colDims: ['B'], titleDims: ['C', 'D', 'E'] };

  it('appends the chosen titles to the target axis in title-zone order', () => {
    expect(computeUnfoldAxes(axes, ['E', 'C'], 'rows')).toEqual({ rowDims: ['A', 'C', 'E'], colDims: ['B'], titleDims: ['D'] });
    expect(computeUnfoldAxes(axes, ['D'], 'cols')).toEqual({ rowDims: ['A'], colDims: ['B', 'D'], titleDims: ['C', 'E'] });
  });

  it('ignores keys that are not titles and leaves the input untouched', () => {
    const r = computeUnfoldAxes(axes, ['A', 'X', 'C'], 'rows');
    expect(r).toEqual({ rowDims: ['A', 'C'], colDims: ['B'], titleDims: ['D', 'E'] });
    expect(axes).toEqual({ rowDims: ['A'], colDims: ['B'], titleDims: ['C', 'D', 'E'] });
  });
});

describe('buildPivotedMdx — dimSets', () => {
  it('a set expression wins over the loaded names of the same dimension', () => {
    const mdx = buildPivotedMdx({
      cube: 'Sales', rowDims: ['A', 'P'], colDims: ['C'], titleDims: [],
      dimSubsets: { A: ['a1'], P: ['p1'], C: ['c1'] },
      dimSets: { P: allLeavesExpr('P') },
      titleAssignments: {}, suppressRows: true, suppressCols: false,
    });
    expect(mdx).toContain('{TM1FILTERBYLEVEL({TM1SUBSETALL([P].[P])}, 0)}');
    expect(mdx).not.toContain('[P].[P].[p1]');
    expect(mdx).toContain('[A].[A].[a1]');
  });
});
