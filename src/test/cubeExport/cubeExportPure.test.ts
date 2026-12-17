import { describe, it, expect } from 'vitest';
import { buildExportMdx, formatLine, keepCell, memberLabel, memberSelect, pickFromSelection } from '../../cubeExport/cubeExportPure';

const all = { skipZero: true, skipConsolidated: true, skipRuleDerived: true };
const none = { skipZero: false, skipConsolidated: false, skipRuleDerived: false };

describe('buildExportMdx', () => {
  it('crossjoins every pick on axis 0 and escapes names', () => {
    const mdx = buildExportMdx('C]ube', [
      { dim: 'D]1', hier: 'D]1', mode: 'leaves' },
      { dim: 'D2', hier: 'Main', mode: 'expression', expression: 'TM1SUBSETTOSET([D2].[Main],"S")' },
      { dim: 'D3', hier: 'D3', mode: 'list', elements: ['a]b', 'c'] },
    ], all);
    expect(mdx).toBe(
      'SELECT NON EMPTY {TM1FILTERBYLEVEL({TM1SUBSETALL([D]]1].[D]]1])},0)}'
      + ' * {TM1FILTERBYLEVEL({TM1SUBSETTOSET([D2].[Main],"S")},0)}'
      + ' * {TM1FILTERBYLEVEL({[D3].[D3].[a]]b],[D3].[D3].[c]},0)}'
      + ' ON 0 FROM [C]]ube]',
    );
  });

  it('drops NON EMPTY and the level filter when both are off', () => {
    expect(buildExportMdx('C', [{ dim: 'D', hier: 'D', mode: 'list', elements: ['x'] }], none))
      .toBe('SELECT {[D].[D].[x]} ON 0 FROM [C]');
  });
});

describe('formatLine', () => {
  it('quotes only fields that need it', () => {
    expect(formatLine(['a', 'b;c', 'd"e'], 1.5, ';')).toBe('a;"b;c";"d""e";1.5');
    expect(formatLine(['a', 'b;c'], null, '\t')).toBe('a\tb;c\t');
  });
});

describe('keepCell', () => {
  it('drops rule-derived and empty cells only when asked', () => {
    expect(keepCell({ Value: 5, RuleDerived: true }, all)).toBe(false);
    expect(keepCell({ Value: 5, RuleDerived: true }, none)).toBe(true);
    expect(keepCell({ Value: '', RuleDerived: false }, all)).toBe(false);
    expect(keepCell({ Value: 0 }, none)).toBe(true);
  });
});

describe('memberLabel', () => {
  it('writes the alias value only for a dimension that asks for one', () => {
    const m = { Name: 'e1', Attributes: { Short: 'A1' } };
    expect(memberLabel(m, 'Short')).toBe('A1');
    expect(memberLabel(m, '')).toBe('e1');
    expect(memberLabel({ Name: 'e2', Attributes: {} }, 'Short')).toBe('e2');
  });
});

describe('pickFromSelection', () => {
  it('turns each browser answer into a pick and keeps the alias', () => {
    expect(pickFromSelection('D', 'H', { kind: 'elements', names: ['a'] }, 'Short')).toEqual({ dim: 'D', hier: 'H', alias: 'Short', mode: 'list', elements: ['a'] });
    expect(pickFromSelection('D', 'H', { kind: 'elements', names: [] }, '')).toEqual({ dim: 'D', hier: 'H', alias: '', mode: 'leaves' });
    expect(pickFromSelection('D]', 'H', { kind: 'all' }, '')).toMatchObject({ mode: 'expression', expression: 'TM1SUBSETALL([D]]].[H])' });
    expect(pickFromSelection('D', 'H', { kind: 'expression', expression: 'X' }, '')).toMatchObject({ mode: 'expression', expression: 'X' });
  });
});

describe('memberSelect', () => {
  const pick = (alias: string) => ({ dim: 'D', hier: 'D', alias, mode: 'leaves' as const });
  it('selects plain alias names by path and falls back to all attributes for any other name', () => {
    expect(memberSelect([pick(''), pick('')])).toBe('Name');
    expect(memberSelect([pick('Short'), pick('Short'), pick('Code_2')])).toBe('Name,Attributes/Short,Attributes/Code_2');
    expect(memberSelect([pick('Short'), pick('Long Name')])).toBe('Name,Attributes');
  });
});
