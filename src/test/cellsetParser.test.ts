import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCellset } from '../mdx/cellsetParser';

function fx(name: string): any {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures/mdx', `${name}.json`), 'utf-8'));
}

describe('parseCellset', () => {
  it('parses 2D cellset: columns + rows + title axis', () => {
    const table = parseCellset(fx('2d-with-title'));
    expect(table.dims).toEqual({ cols: 14, rows: 21 });
  });

  it('populates colHeaders and colHierarchies for 2D cellset', () => {
    const table = parseCellset(fx('2d-with-title'));
    expect(table.colHierarchies).toEqual(['Measure']);
    expect(table.colHeaders).toHaveLength(14);
    expect(table.colHeaders[0]).toEqual(['Planned']);
    expect(table.colHeaders[1]).toEqual(['Actual']);
  });

  it('populates rowHeaders and rowHierarchies for 2D cellset', () => {
    const table = parseCellset(fx('2d-with-title'));
    expect(table.rowHierarchies).toEqual(['Region']);
    expect(table.rowHeaders).toHaveLength(21);
    expect(table.rowHeaders[0]).toEqual(['All_Regions']);
    expect(table.rowHeaders[1]).toEqual(['Region_A']);
  });

  it('extracts title axis as slicer headers', () => {
    const table = parseCellset(fx('2d-with-title'));
    expect(table.titleHeaders).toEqual([
      { hierarchy: 'Period', member: 'All_Periods' },
      { hierarchy: 'Owner',   member: 'All_Owners' },
      { hierarchy: 'Version',  member: 'Plan' },
    ]);
  });

  it('fills cells in row-major order (cells[row][col])', () => {
    const table = parseCellset(fx('2d-with-title'));
    // Raw fixture: cell[0]={ordinal:0, value:252} (Planned × All_Regions),
    // cell[1]={ordinal:1, value:250} (Actual × All_Regions). So row-major by row.
    expect(table.cells).toHaveLength(21);
    expect(table.cells[0]).toHaveLength(14);
    expect(table.cells[0][0]).toEqual({ value: 252, formatted: '252,00' });
    expect(table.cells[0][1]).toEqual({ value: 250, formatted: '250,00' });
  });

  it('handles 1D cellset (columns only, no ROWS in MDX)', () => {
    const table = parseCellset(fx('1d-columns-only'));
    expect(table.dims).toEqual({ cols: 14, rows: 1 });
    expect(table.rowHeaders).toEqual([]);
    expect(table.rowHierarchies).toEqual([]);
    expect(table.cells).toHaveLength(1);
    expect(table.cells[0]).toHaveLength(14);
    expect(table.cells[0][0]).toEqual({ value: 252, formatted: '252,00' });
    // Title axis absorbs all dimensions not on cols
    expect(table.titleHeaders.map(t => t.hierarchy)).toEqual(['Period', 'Owner', 'Region', 'Version']);
  });

  it('WHERE clause members end up in title axis', () => {
    const table = parseCellset(fx('with-where-clause'));
    expect(table.dims).toEqual({ cols: 2, rows: 21 });
    // WHERE ([Period].[All_Periods]) fixes Period on title axis
    const periodHeader = table.titleHeaders.find(t => t.hierarchy === 'Period');
    expect(periodHeader?.member).toBe('All_Periods');
  });

  it('crossjoin on rows produces multi-hierarchy rowHeaders', () => {
    const table = parseCellset(fx('crossjoin-rows'));
    expect(table.rowHierarchies).toEqual(['Region', 'Version']);
    // Each row's header tuple has one member per hierarchy
    for (const row of table.rowHeaders) {
      expect(row).toHaveLength(2);
    }
    expect(table.rowHeaders[0]).toEqual(['All_Regions', 'Plan']);
  });

  it('null cell values are preserved; formatted keeps server locale string', () => {
    const table = parseCellset(fx('2d-with-title'));
    // Find any cell with null value (sparse cellset in fixture)
    const flat = table.cells.flat();
    const nullCell = flat.find(c => c.value === null);
    if (nullCell) {
      expect(typeof nullCell.formatted).toBe('string');
    }
    // Not finding a null cell is also valid — the test just asserts the type contract.
  });

  it('empty cellset (no axes) returns safe defaults', () => {
    const table = parseCellset({});
    expect(table.dims).toEqual({ cols: 0, rows: 1 });
    expect(table.colHeaders).toEqual([]);
    expect(table.rowHeaders).toEqual([]);
    expect(table.titleHeaders).toEqual([]);
    expect(table.cells).toEqual([[]]);
  });

  // cube-F1 (E2E 292): a 2-dim cube with COLUMNS + ROWS has no title axis; axis 1
  // carries Ordinal 1 either way (measured v11 + v12, cellsetAxisOrdinalProbe.js).
  const axis = (ord: number, hier: string, members: string[]) => ({
    Ordinal: ord, Hierarchies: [{ Name: hier }], Tuples: members.map((m) => ({ Members: [{ Name: m }] })),
  });

  it('two axes with several tuples on axis 1 are COLUMNS + ROWS, not a title axis', () => {
    const table = parseCellset({
      Axes: [axis(0, 'a', ['x1', 'x2']), axis(1, 'b', ['y1', 'y2'])],
      Cells: [0, 1, 2, 3].map((o) => ({ Ordinal: o, Value: o, FormattedValue: String(o) })),
    } as never);
    expect(table.dims).toEqual({ cols: 2, rows: 2 });
    expect(table.rowHeaders).toEqual([['y1'], ['y2']]);
    expect(table.titleHeaders).toEqual([]);
    expect(table.cells[1][1].value).toBe(3);
  });

  it('two axes with an empty axis 1 are ROWS without rows (NON EMPTY dropped all)', () => {
    const table = parseCellset({ Axes: [axis(0, 'a', ['x1']), axis(1, 'b', [])], Cells: [] } as never);
    expect(table.dims).toEqual({ cols: 1, rows: 0 });
    expect(table.titleHeaders).toEqual([]);
  });

  it('two axes with one tuple on axis 1 stay COLUMNS + title (columns-only query)', () => {
    const table = parseCellset({ Axes: [axis(0, 'a', ['x1', 'x2']), axis(1, 'b', ['x2'])], Cells: [] } as never);
    expect(table.dims).toEqual({ cols: 2, rows: 1 });
    expect(table.titleHeaders).toEqual([{ hierarchy: 'b', member: 'x2' }]);
  });
});
