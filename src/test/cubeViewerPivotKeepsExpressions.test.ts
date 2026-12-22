/**
 * Rebuilding the axes of an MDX view must keep the set expressions it already has.
 *
 * Bug report 2026-12-22: moving one row dimension into the context turned every
 * other axis (`FILTER({TM1SUBSETALL(…)}, …)`, a `[M1]:[M12]` range) into the
 * list of members that had survived zero suppression. The view then never
 * showed a member that got data later.
 *
 * Same hand-rolled DOM stubs as `cubeViewerAxisLocalPivotSelection.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.hoisted(() => {
  class FakeElement {
    className = '';
    textContent = '';
    title = '';
    dataset: Record<string, string> = {};
    classList = { add: () => {}, remove: () => {}, contains: () => false, toggle: () => {} };
    appendChild(child: unknown): unknown { return child; }
    value = '';
    listeners: Record<string, () => void> = {};
    addEventListener(type: string, fn: () => void): void { this.listeners[type] = fn; }
    querySelectorAll(): unknown[] { return []; }
    querySelector(): null { return null; }
  }
  (globalThis as unknown as { window?: unknown }).window ??= {};
  const byId: Record<string, FakeElement> = {};
  for (const id of ['btn-mdx', 'mdx-modal', 'mdx-text', 'mdx-close-btn', 'mdx-copy-btn', 'mdx-run-btn']) { byId[id] = new FakeElement(); }
  (globalThis as unknown as { document?: unknown }).document = {
    createElement: () => new FakeElement(),
    getElementById: (id: string) => byId[id] ?? null,
    addEventListener: () => {},
  };
  (globalThis as unknown as { CSS?: unknown }).CSS ??= { escape: (s: string) => s };
});

const { requestRefreshSpy, postSpy, titleSelects } = vi.hoisted(() => ({
  postSpy: vi.fn(),
  requestRefreshSpy: vi.fn(),
  titleSelects: [] as Array<{ dataset: { dim: string }; value: string }>,
}));

vi.mock('../webviewClient/cubeViewerMonaco/vscodeApi', () => ({ vscode: { postMessage: postSpy } }));
vi.mock('../webviewClient/cubeViewerMonaco/dom', () => {
  const zone = () => ({ appendChild: vi.fn(), querySelectorAll: () => [], querySelector: () => null });
  const refs = {
    zoneRows: zone(), zoneCols: zone(),
    zoneTitles: { ...zone(), querySelectorAll: (q: string) => (q === '.title-elem-sel' ? titleSelects : []) },
    gridContainer: { querySelectorAll: () => [] },
    chkSuppRows: {}, chkSuppCols: {},
  };
  return { getRefs: () => refs, isToggleOn: () => true, showToast: vi.fn(), showError: vi.fn(), setToggleOn: vi.fn(), refreshTdClassByValue: vi.fn() };
});
vi.mock('../webviewClient/_shared/filterCombo', () => ({ attachTitleCombo: (s: unknown) => s, closeTitleCombo: vi.fn() }));
vi.mock('../webviewClient/cubeViewerMonaco/grid', () => ({ renderGrid: vi.fn() }));
vi.mock('../webviewClient/cubeViewerMonaco/refreshBridge', () => ({ requestRefresh: requestRefreshSpy, setRefreshFn: vi.fn() }));

import { state } from '../webviewClient/cubeViewerMonaco/state';
import { moveDimToZone, swapAxes } from '../webviewClient/cubeViewerMonaco/axis';
import { buildCurrentMdx, effectiveInlineMdx, setInlineMdx } from '../webviewClient/cubeViewerMonaco/mdxBuild';
import { wireMdxButton } from '../webviewClient/cubeViewerMonaco/mdxView';
import type { MatrixData } from '../webviewClient/cubeViewerMonaco/state';

const leaves = (d: string) => `{FILTER({TM1SUBSETALL([${d}].[${d}])}, [${d}].[${d}].CURRENTMEMBER.PROPERTIES("ELEMENT_TYPE") = "1")}`;
const MONTHS = '{[Month].[Month].[M1]:[Month].[Month].[M12]}';
const BASE = `SELECT
  NON EMPTY CROSSJOIN({[Year].[Year].[2024],[Year].[Year].[2025]}, ${MONTHS}) DIMENSION PROPERTIES [Month].[Month].[DEU] ON COLUMNS,
  NON EMPTY CROSSJOIN(CROSSJOIN({ [ID].[ID].[7] }, ${leaves('Job')}), ${leaves('Unit')}) ON ROWS
FROM [Plan]`;

function matrix(): MatrixData {
  const rowTuples = [['7', 'J1', 'U1'], ['7', 'J1', 'U2']];
  const colTuples = [['2024', 'M1'], ['2024', 'M2']];
  return {
    rowDims: ['ID', 'Job', 'Unit'], colDims: ['Year', 'Month'], rowTuples, colTuples,
    rowElements: rowTuples.map((t) => t.join(' / ')), colElements: colTuples.map((t) => t.join(' / ')),
    values: { '0,0': '1', '0,1': '2', '1,0': '3', '1,1': '4' }, numCols: 2,
  };
}

function open(mdx: string): void {
  state.originalMdx = mdx;
  setInlineMdx(mdx);
}

beforeEach(() => {
  requestRefreshSpy.mockReset();
  titleSelects.length = 0;
  Object.assign(state, {
    cubeName: 'Plan', isMdxView: true, paged: false, _mdxAxisDirty: false,
    rowDims: ['ID', 'Job', 'Unit'], colDims: ['Year', 'Month'], titleDims: [],
    titleAssignments: {}, dimSelections: {}, dimAliases: {}, hierarchies: {},
    headerSelection: {}, localFocus: null, collapsed: {}, lastMatrix: matrix(),
  });
  open(BASE);
});

describe('pivoting an MDX view keeps its set expressions', () => {
  it('row dimension into the context: the other axes stay dynamic', () => {
    titleSelects.push({ dataset: { dim: 'ID' }, value: '7' });
    moveDimToZone('ID', 'titles');
    expect(requestRefreshSpy).not.toHaveBeenCalled();
    const mdx = state.lastInlineMdx!;
    expect(mdx).toContain(`NON EMPTY CROSSJOIN(${leaves('Job')}, ${leaves('Unit')}) ON ROWS`);
    expect(mdx).toContain(MONTHS);
    expect(mdx).toContain('{[Year].[Year].[2024],[Year].[Year].[2025]}');
    expect(mdx).toContain('WHERE ( [ID].[ID].[7] )');
    expect(mdx.match(/\[ID\]\.\[ID\]/g)).toHaveLength(1);
  });

  it('keeps the DIMENSION PROPERTIES of the dimensions still on an axis', () => {
    moveDimToZone('ID', 'titles');
    expect(state.lastInlineMdx).toContain('DIMENSION PROPERTIES [Month].[Month].[DEU] ON COLUMNS');
    moveDimToZone('Month', 'rows');
    expect(state.lastInlineMdx).toContain('DIMENSION PROPERTIES [Month].[Month].[DEU] ON ROWS');
  });

  it('survives several pivots in a row', () => {
    moveDimToZone('ID', 'titles');
    moveDimToZone('Unit', 'cols');
    swapAxes();
    expect(state.lastInlineMdx).toContain(leaves('Job'));
    expect(state.lastInlineMdx).toContain(leaves('Unit'));
    expect(state.lastInlineMdx).toContain(MONTHS);
  });

  it('an explicit selection still wins over the old expression', () => {
    state.dimSelections.Job = { kind: 'elements', names: ['J1'] };
    state.dimSelections.Unit = { kind: 'all' };
    moveDimToZone('ID', 'titles');
    expect(state.lastInlineMdx).toContain('CROSSJOIN({ [Job].[Job].[J1] }, {TM1SUBSETALL([Unit].[Unit])}) ON ROWS');
  });

  it('a local focus is not a set expression: its visible names travel', () => {
    state.localFocus = { dim: 'Unit', visible: new Set(['U2']) };
    moveDimToZone('ID', 'titles');
    expect(state.lastInlineMdx).toContain(`CROSSJOIN(${leaves('Job')}, { [Unit].[Unit].[U2] }) ON ROWS`);
  });

  it('marked headers do not narrow the axis', () => {
    state.headerSelection = { Unit: new Set(['U1']) };
    moveDimToZone('ID', 'titles');
    expect(state.lastInlineMdx).toContain(leaves('Unit'));
  });

  it('keeps the WITH clause the expressions may refer to', () => {
    const calc = 'WITH MEMBER [Value].[Value].[X] AS 1\n';
    open(calc + BASE);
    moveDimToZone('ID', 'titles');
    expect(state.lastInlineMdx!.startsWith(`${calc}SELECT`)).toBe(true);
  });

  it('a set combining several dimensions has no set per dimension: names, as before', () => {
    open('SELECT {[Year].[Year].[2024]} * {[Month].[Month].[M1]} ON 0, '
      + '{([ID].[ID].[7], [Job].[Job].[J1], [Unit].[Unit].[U1]), ([ID].[ID].[7], [Job].[Job].[J1], [Unit].[Unit].[U2])} ON 1 FROM [Plan]');
    moveDimToZone('ID', 'titles');
    expect(state.lastInlineMdx).toContain('CROSSJOIN({ [Job].[Job].[J1] }, { [Unit].[Unit].[U1], [Unit].[Unit].[U2] }) ON ROWS');
  });

  it('a line comment behind a set does not swallow the rest', () => {
    open(`SELECT {[Year].[Year].[2024]} * ${MONTHS} ON 0,\n{[ID].[ID].[7]} * ${leaves('Job')} -- jobs\n * ${leaves('Unit')} ON 1 FROM [Plan]`);
    moveDimToZone('ID', 'titles');
    expect(state.lastInlineMdx).toContain(`${leaves('Job')} -- jobs\n, ${leaves('Unit')}) ON ROWS`);
  });
});

describe('a filter on one dimension leaves the others dynamic', () => {
  it('replaces only the filtered dimension', () => {
    state.dimSelections.Job = { kind: 'elements', names: ['J1'] };
    const mdx = buildCurrentMdx();
    expect(mdx).toContain('{[Job].[Job].[J1]}');
    expect(mdx).toContain(leaves('Unit'));
    expect(mdx).toContain(MONTHS);
    expect(mdx).toContain('DIMENSION PROPERTIES [Month].[Month].[DEU] ON COLUMNS');
  });

  it('a native view keeps building from the loaded tuples', () => {
    state.isMdxView = false;
    expect(buildCurrentMdx()).not.toContain('FILTER(');
  });
});

describe('MDX run from the MDX window replaces what was picked before', () => {
  const el = (id: string) => document.getElementById(id) as unknown as { value: string; listeners: Record<string, () => void> };
  function run(mdx: string): void {
    wireMdxButton();
    el('mdx-text').value = mdx;
    postSpy.mockClear();
    el('mdx-run-btn').listeners.click();
  }

  it('an older selection does not replace the new expressions', () => {
    state.dimSelections = { Job: { kind: 'elements', names: ['J1'] }, Unit: { kind: 'consolidation', name: 'U1' } };
    run(BASE);
    expect(state.dimSelections).toEqual({});
    expect(buildCurrentMdx()).toContain(`CROSSJOIN(CROSSJOIN({ [ID].[ID].[7] }, ${leaves('Job')}), ${leaves('Unit')}) ON ROWS`);
    moveDimToZone('ID', 'titles');
    expect(state.lastInlineMdx).toContain(`CROSSJOIN(${leaves('Job')}, ${leaves('Unit')}) ON ROWS`);
  });

  it('the host drops its copy too, before the query runs', () => {
    state.dimSelections = { Job: { kind: 'elements', names: ['J1'] } };
    run(BASE);
    expect(postSpy.mock.calls.map(([m]) => m)).toEqual([
      { type: 'applyDimSelections', selections: { Job: null } },
      expect.objectContaining({ type: 'runInlineMdx', mdx: BASE }),
    ]);
  });

  it('a local focus and collapsed nodes of the old grid are gone', () => {
    state.localFocus = { dim: 'Unit', visible: new Set(['U2']) };
    state.collapsed = { Unit: { U1: true } };
    run(BASE);
    expect(state.localFocus).toBeNull();
    expect(effectiveInlineMdx()).toBe(BASE);
  });

  it('an older alias pick does not replace the DIMENSION PROPERTIES of the statement', () => {
    state.dimAliases = { Month: 'ENG', ID: 'Caption' };
    run(BASE);
    moveDimToZone('Month', 'rows');
    expect(state.lastInlineMdx).toContain('[Month].[Month].[DEU]');
    expect(state.lastInlineMdx).not.toContain('ENG');
  });
});
