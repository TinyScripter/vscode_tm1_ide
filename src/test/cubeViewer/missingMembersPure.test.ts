import { describe, it, expect } from 'vitest';
import { dimsToCheck, pruneMissingMembers } from '../../cubeViewer/missingMembersPure';

describe('pruneMissingMembers (w-conc-F5)', () => {
  const sel = { R: { kind: 'elements' as const, names: ['A', 'B2', 'C'] }, K: { kind: 'all' as const } };
  it('drops deleted names, replaces a deleted title, keeps the rest', () => {
    const fix = pruneMissingMembers(sel, { T: 'gone' }, { R: ['a', 'C'], T: ['x', 'y'] }, { T: 'y' });
    expect(fix?.sel.R).toEqual({ kind: 'elements', names: ['A', 'C'] });
    expect(fix?.sel.K).toEqual({ kind: 'all' });
    expect(fix?.titles).toEqual({ T: 'y' });
    expect(fix?.removed).toEqual(['B2', 'gone']);
  });
  it('matches names like TM1 (case and spaces) and returns undefined when nothing is missing', () => {
    expect(pruneMissingMembers(sel, {}, { R: ['a', 'B 2', 'c'] }, {})).toBeUndefined();
  });
  it('an axis whose every name is gone loses its selection', () => {
    const fix = pruneMissingMembers({ R: { kind: 'elements', names: ['X'] } }, {}, { R: ['A'] }, {});
    expect(fix?.sel.R).toBeUndefined();
    expect(fix?.emptied).toEqual(['R']);
  });
  // Review F79: the caller leaves out a dimension whose read failed; that one must stay untouched.
  it('a dimension without a name list keeps its selection and title', () => {
    const fix = pruneMissingMembers(
      { A: { kind: 'elements', names: ['gone', 'a1'] }, B: { kind: 'elements', names: ['b1'] } },
      { TB: 'b-title' }, { A: ['a1'] }, {},
    );
    expect(fix?.sel.B).toEqual({ kind: 'elements', names: ['b1'] });
    expect(fix?.titles).toEqual({ TB: 'b-title' });
    expect(fix?.removed).toEqual(['gone']);
  });
  it('looks up only named selections and titles', () => {
    expect(dimsToCheck(sel, { T: 'x' })).toEqual(['R', 'T']);
  });
});
