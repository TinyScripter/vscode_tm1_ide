import { describe, it, expect } from 'vitest';
import {
  allLeavesExpr, computeUnfoldAxes, estimateUnfold, localCount, unfoldSelectionFor,
  UNFOLD_HARD_LIMIT, UNFOLD_SUPPRESS_REQUIRED_ABOVE,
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
  it('multiplies only the target axis', () => {
    expect(estimateUnfold(10, 4, 'rows', [3, 5], false)).toEqual({ rows: 150, cols: 4, cells: 600, verdict: 'ok' });
    expect(estimateUnfold(10, 4, 'cols', [3, 5], false)).toEqual({ rows: 10, cols: 60, cells: 600, verdict: 'ok' });
  });

  it('one unknown count makes the size unknown — and unknown never blocks', () => {
    expect(estimateUnfold(10, 4, 'rows', [3, null], false)).toEqual({ rows: null, cols: 4, cells: null, verdict: 'unknown' });
    expect(estimateUnfold(null, 4, 'rows', [3], false).verdict).toBe('unknown');
  });

  it('above the suppression threshold: needs suppression, fine with it', () => {
    const n = UNFOLD_SUPPRESS_REQUIRED_ABOVE + 1;
    expect(estimateUnfold(1, 1, 'rows', [n], false).verdict).toBe('needsSuppression');
    expect(estimateUnfold(1, 1, 'rows', [n], true).verdict).toBe('ok');
    expect(estimateUnfold(1, 1, 'rows', [UNFOLD_SUPPRESS_REQUIRED_ABOVE], false).verdict).toBe('ok');
  });

  it('above the hard limit: refused even with suppression', () => {
    expect(estimateUnfold(1000, 1000, 'rows', [1001], true).verdict).toBe('tooLarge');
    expect(estimateUnfold(1, 1, 'rows', [UNFOLD_HARD_LIMIT], true).verdict).toBe('ok');
  });

  it('saturates instead of overflowing', () => {
    const e = estimateUnfold(1e6, 1e6, 'rows', [1e6, 1e6, 1e6], true);
    expect(e.cells).toBe(Number.MAX_SAFE_INTEGER);
    expect(e.verdict).toBe('tooLarge');
  });

  it('no dimension chosen: the grid as it is', () => {
    expect(estimateUnfold(7, 3, 'rows', [], false)).toEqual({ rows: 7, cols: 3, cells: 21, verdict: 'ok' });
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
