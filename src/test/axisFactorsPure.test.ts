import { describe, it, expect } from 'vitest';
import { axisFactorForDim, mapAxisFactorForDim, splitCrossjoinFactors, dimOfSetExpr } from '../mdx/axisFactorsPure';

// The view that triggered the finding (flameY3T1, 2026-08-20): an
// MDX view whose row axis carries the collapse state as a DRILL*MEMBER chain.
// Exactly this chain is what the filter chip should pass on to the Dimension Browser.
const D = '[Konten_Top_Level_Cube].[Konten_Top_Level_Cube]';
const KONTEN_SET = `{DRILLDOWNMEMBER(DRILLDOWNMEMBER(DRILLDOWNMEMBER(DRILLDOWNMEMBER(DRILLDOWNMEMBER(DRILLUPMEMBER(DRILLUPMEMBER(${D}.MEMBERS , {${D}.[Umsätze]}) , {${D}.[Ergebnis (EBIT)]}) , {${D}.[Ergebnis (EBIT)]}) , {${D}.[Summe Erträge]}) , {${D}.[Umsätze]}) , {${D}.[Primäraufwand]}) , {${D}.[MaterialCost]})}`;
const MONATE_SET = '{DRILLUPMEMBER(DRILLDOWNMEMBER({[Monate].[Monate].[PM12]} , {[Monate].[Monate].[PM12]}) , {[Monate].[Monate].[PM12]})}';
const DATENARTEN_SET = '{TM1FILTERBYLEVEL([Datenarten].[Datenarten].MEMBERS , 0)}';
const VALUEFIELDS_SET = '{[ValueFields].[ValueFields].[Wert und Menge^Wert],[ValueFields].[ValueFields].[SuWertfelder^Menge]}';
const VIEW_MDX = `SELECT NON EMPTY {[Jahre].[Jahre].[2025]} * ${MONATE_SET} * ${DATENARTEN_SET} ON COLUMNS , NON EMPTY ${KONTEN_SET} * ${VALUEFIELDS_SET} ON ROWS FROM [Top_Level_Cube] WHERE ([Stations].[Stations].[CC2026_A12_C],[Datenquellen].[Datenquellen].[Eingabe_Top_Level_Cube])`;

describe('splitCrossjoinFactors', () => {
  it('splits at the top-level stars', () => {
    expect(splitCrossjoinFactors('{A} * {B} * {C}')).toEqual(['{A}', '{B}', '{C}']);
  });

  it('leaves a star inside parentheses alone', () => {
    expect(splitCrossjoinFactors('{FOO({A} * {B})} * {C}')).toEqual(['{FOO({A} * {B})}', '{C}']);
  });

  it('resolves CROSSJOIN — nested too', () => {
    expect(splitCrossjoinFactors('CROSSJOIN(CROSSJOIN({A}, {B}), {C})')).toEqual(['{A}', '{B}', '{C}']);
  });

  it('mixes both notations', () => {
    expect(splitCrossjoinFactors('CROSSJOIN({A}, {B}) * {C}')).toEqual(['{A}', '{B}', '{C}']);
  });

  it('returns a single factor unchanged', () => {
    expect(splitCrossjoinFactors('  {A}  ')).toEqual(['{A}']);
  });

  it('leaves a `*` in an element name alone', () => {
    expect(splitCrossjoinFactors('{[D].[D].[a*b]} * {[E].[E].[x]}'))
      .toEqual(['{[D].[D].[a*b]}', '{[E].[E].[x]}']);
  });

  it('leaves a `*` in a string literal alone', () => {
    expect(splitCrossjoinFactors('{TM1FILTERBYPATTERN([D].[D].MEMBERS, "a*b")} * {[E].[E].[x]}'))
      .toEqual(['{TM1FILTERBYPATTERN([D].[D].MEMBERS, "a*b")}', '{[E].[E].[x]}']);
  });
});

describe('dimOfSetExpr', () => {
  it('reads the dimension from the first bracketing', () => {
    expect(dimOfSetExpr(KONTEN_SET)).toBe('Konten_Top_Level_Cube');
    expect(dimOfSetExpr(MONATE_SET)).toBe('Monate');
    expect(dimOfSetExpr(DATENARTEN_SET)).toBe('Datenarten');
  });

  it('turns `]]` back into a `]`', () => {
    expect(dimOfSetExpr('{[Kon]]ten].[Kon]]ten].MEMBERS}')).toBe('Kon]ten');
  });

  it('returns null without bracketing', () => {
    expect(dimOfSetExpr('{}')).toBeNull();
  });
});

describe('axisFactorForDim', () => {
  it('returns the row factor of the triggering view', () => {
    expect(axisFactorForDim(VIEW_MDX, 'Konten_Top_Level_Cube')).toBe(KONTEN_SET);
  });

  it('also finds the column factors', () => {
    expect(axisFactorForDim(VIEW_MDX, 'Monate')).toBe(MONATE_SET);
    expect(axisFactorForDim(VIEW_MDX, 'Datenarten')).toBe(DATENARTEN_SET);
    expect(axisFactorForDim(VIEW_MDX, 'ValueFields')).toBe(VALUEFIELDS_SET);
  });

  it('strips a NON EMPTY before the first factor', () => {
    expect(axisFactorForDim(VIEW_MDX, 'Jahre')).toBe('{[Jahre].[Jahre].[2025]}');
  });

  it('returns null for a dimension in the WHERE — it is on no axis', () => {
    expect(axisFactorForDim(VIEW_MDX, 'Stations')).toBeNull();
    expect(axisFactorForDim(VIEW_MDX, 'Datenquellen')).toBeNull();
  });

  it('returns null for an unknown dimension', () => {
    expect(axisFactorForDim(VIEW_MDX, 'Gibtsnicht')).toBeNull();
  });

  it('copes with numeric axes', () => {
    const mdx = 'SELECT {[A].[A].MEMBERS} ON 0, {[B].[B].MEMBERS} * {[C].[C].MEMBERS} ON 1 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'C')).toBe('{[C].[C].MEMBERS}');
  });

  it('takes an axis with only one dimension as a whole', () => {
    const mdx = 'SELECT {[A].[A].MEMBERS} ON 0, {[B].[B].MEMBERS} ON 1 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'B')).toBe('{[B].[B].MEMBERS}');
  });

  it('returns null when a factor mixes several dimensions', () => {
    // A factor that names the target dimension only as an extra does NOT describe
    // its set — setting it as the base would claim a foreign axis.
    const mdx = 'SELECT {[A].[A].MEMBERS} ON 0, {FILTER([B].[B].MEMBERS, [C].[C].[x] > 0)} ON 1 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'C')).toBeNull();
    expect(axisFactorForDim(mdx, 'B')).toBe('{FILTER([B].[B].MEMBERS, [C].[C].[x] > 0)}');
  });

  it('returns null for a tuple list — it describes several dimensions at once', () => {
    // The Cube Viewer writes a native view's multi-dimension axis as the exact
    // tuples it got back (`mdxBuild#_buildAxisExpr`). Claimed by the first
    // dimension, the Dimension Browser showed the members of ALL of them as
    // that dimension's set (bug report 2026-11-20).
    const mdx = 'SELECT {[M].[M].[x]} ON 0, { ([Y].[Y].[y1], [P].[P].[p1], [V].[V].[v1]), '
      + '([Y].[Y].[y1], [P].[P].[p1], [V].[V].[v2]) } ON 1 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'Y')).toBeNull();
    expect(axisFactorForDim(mdx, 'P')).toBeNull();
    expect(axisFactorForDim(mdx, 'M')).toBe('{[M].[M].[x]}');
  });

  it('returns null for a union of crossjoins inside one set', () => {
    // The shape of the reported view, shortened: the stars sit inside the
    // outer braces, so the top-level split leaves ONE factor that begins with Y.
    const set = '{{[Y].[Y].[y1]}*{[P].[P].[p1]}*{EXCEPT({[V].[V].[v1],[V].[V].[v2]}, {[V].[V].[v2]}, ALL)}, '
      + '{[Y].[Y].[y2]}*{TM1SubsetToSet([P].[P],"S1","public")}*{[V].[V].[v1]}}';
    const mdx = `SELECT {[M].[M].[x]} ON 0, ${set} ON 1 FROM [Cube]`;
    expect(axisFactorForDim(mdx, 'Y')).toBeNull();
    expect(axisFactorForDim(mdx, 'V')).toBeNull();
  });

  it('keeps a FILTER whose condition multiplies — arithmetic is no crossjoin', () => {
    const mdx = 'SELECT {[A].[A].MEMBERS} ON 0, {FILTER([B].[B].MEMBERS, [C].[C].[x] * 2 > 0)} ON 1 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'B')).toBe('{FILTER([B].[B].MEMBERS, [C].[C].[x] * 2 > 0)}');
  });

  it('keeps a FILTER whose condition reads a cell by tuple — the tuple is no member of the set', () => {
    // Codex review 2026-11-21: the result of FILTER holds members of its first
    // argument only; the tuple just addresses the cell the condition compares.
    const filter = 'FILTER([B].[B].MEMBERS, ([M].[M].[Sales], [V].[V].[Actual]) > 0)';
    const mdx = `SELECT ${filter} ON 0 FROM [Cube]`;
    expect(axisFactorForDim(mdx, 'B')).toBe(filter);
    expect(axisFactorForDim(mdx, 'M')).toBeNull();
    expect(axisFactorForDim(mdx, 'V')).toBeNull();
    // The TM1 spelling with the cube in front, and the other value functions.
    const cube = '{FILTER([B].[B].MEMBERS, [Cube].([M].[M].[Sales], [V].[V].[Actual]) > 0)}';
    expect(axisFactorForDim(`SELECT ${cube} ON 0 FROM [Cube]`, 'B')).toBe(cube);
    const top = '{TOPCOUNT({[B].[B].MEMBERS}, 5, ([M].[M].[Sales], [V].[V].[Actual]))}';
    expect(axisFactorForDim(`SELECT ${top} ON 0 FROM [Cube]`, 'B')).toBe(top);
    const order = '{ORDER({[B].[B].MEMBERS}, ([M].[M].[Sales], [V].[V].[Actual]), BDESC)}';
    expect(axisFactorForDim(`SELECT ${order} ON 0 FROM [Cube]`, 'B')).toBe(order);
  });

  it('returns null for a FILTER over a set that combines dimensions', () => {
    for (const set of ['{[B].[B].[x]} * {[C].[C].[y]}', '{([B].[B].[x], [C].[C].[y])}']) {
      const mdx = `SELECT {FILTER(${set}, [M].[M].[a] > 0)} ON 0 FROM [Cube]`;
      expect(axisFactorForDim(mdx, 'B')).toBeNull();
    }
  });

  it('returns null for a CROSSJOIN call inside a set — the function form of the nested star', () => {
    // Codex review 2026-11-21.
    const mdx = 'SELECT {CROSSJOIN({[B].[B].[x]}, {[C].[C].[y]})} ON 0 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'B')).toBeNull();
    expect(axisFactorForDim(mdx, 'C')).toBeNull();
    // The call that IS the factor is still taken apart.
    const direct = 'SELECT CROSSJOIN({[B].[B].[x]}, {[C].[C].[y]}) ON 0 FROM [Cube]';
    expect(axisFactorForDim(direct, 'B')).toBe('{[B].[B].[x]}');
    expect(axisFactorForDim(direct, 'C')).toBe('{[C].[C].[y]}');
  });

  it('still takes a one-dimension tuple list and a function call with several arguments', () => {
    expect(axisFactorForDim('SELECT {([Y].[Y].[a]), ([Y].[Y].[b])} ON 0 FROM [Cube]', 'Y'))
      .toBe('{([Y].[Y].[a]), ([Y].[Y].[b])}');
    expect(axisFactorForDim('SELECT {TM1FILTERBYLEVEL({[Y].[Y].MEMBERS}, 0)} ON 0 FROM [Cube]', 'Y'))
      .toBe('{TM1FILTERBYLEVEL({[Y].[Y].MEMBERS}, 0)}');
  });

  it('returns null when the same dimension stands twice on one axis', () => {
    const mdx = 'SELECT {[A].[A].MEMBERS} ON 0, {[B].[B].[x]} * {[B].[B].[y]} ON 1 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'B')).toBeNull();
  });

  it('returns null for a GENERATE over two dimensions — its result is the second set', () => {
    const mdx = 'SELECT GENERATE({[A].[A].[x]}, {[B].[B].[y]}) ON 0 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'A')).toBeNull();
    // Within one dimension it stays that dimension's set.
    const own = 'SELECT GENERATE({[A].[A].[x]}, {[A].[A].CURRENTMEMBER.CHILDREN}) ON 0 FROM [Cube]';
    expect(axisFactorForDim(own, 'A')).toBe('GENERATE({[A].[A].[x]}, {[A].[A].CURRENTMEMBER.CHILDREN})');
  });

  it('keeps a GENERATE whose second set is ranked by another dimension', () => {
    const f = 'GENERATE({[A].[A].[x]}, TOPCOUNT([A].[A].CURRENTMEMBER.CHILDREN, 3, [M].[M].[y]))';
    expect(axisFactorForDim(`SELECT ${f} ON 0 FROM [Cube]`, 'A')).toBe(f);
  });

  it('splits NEST and NONEMPTYCROSSJOIN, the v12 spellings, like CROSSJOIN', () => {
    expect(axisFactorForDim('SELECT NEST({[A].[A].[x]}, {[B].[B].[y]}) ON 0 FROM [Cube]', 'B')).toBe('{[B].[B].[y]}');
    expect(axisFactorForDim('SELECT NONEMPTYCROSSJOIN({[A].[A].[x]}, {[B].[B].[y]}) ON 0 FROM [Cube]', 'A')).toBe('{[A].[A].[x]}');
    // ...and nested inside a set they combine, like the nested star.
    expect(axisFactorForDim('SELECT {NEST({[A].[A].[x]}, {[B].[B].[y]})} ON 0 FROM [Cube]', 'A')).toBeNull();
    const wrapped = mapAxisFactorForDim('SELECT NEST({[A].[A].[x]}, {[B].[B].[y]}) ON 0 FROM [Cube]', 'A', (f) => `W(${f})`);
    expect(wrapped).toBe('SELECT NEST(W({[A].[A].[x]}), {[B].[B].[y]}) ON 0 FROM [Cube]');
  });

  it('is not thrown off by a comment inside a factor', () => {
    const mdx = 'SELECT {[A].[A].[x] /* not [B], not (a, b) */} * {[B].[B].[y]} ON 0 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'A')).toBe('{[A].[A].[x] /* not [B], not (a, b) */}');
  });

  it('strips an appended DIMENSION PROPERTIES', () => {
    const mdx = 'SELECT {[A].[A].MEMBERS} ON 0, {[B].[B].MEMBERS} DIMENSION PROPERTIES [B].[B].[Caption] ON 1 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'B')).toBe('{[B].[B].MEMBERS}');
  });

  it('strips several DIMENSION PROPERTIES entries, whose comma is no axis separator', () => {
    const mdx = 'SELECT {[A].[A].MEMBERS} * {[B].[B].MEMBERS} DIMENSION PROPERTIES [A].[A].[T], [B].[B].[T] ON 0 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'A')).toBe('{[A].[A].MEMBERS}');
    expect(mapAxisFactorForDim(mdx, 'A', (f) => `W(${f})`)).toBe(mdx.replace('{[A].[A].MEMBERS}', 'W({[A].[A].MEMBERS})'));
  });

  it('leaves NON EMPTY and comments in front of the set out of the factor', () => {
    const mdx = 'SELECT /* cols */ NON EMPTY{[A].[A].MEMBERS} ON 0,\n-- rows\nNON EMPTY CROSSJOIN({[B].[B].[x]}, {[C].[C].[y]}) ON 1 FROM [Cube]';
    expect(axisFactorForDim(mdx, 'A')).toBe('{[A].[A].MEMBERS}');
    expect(axisFactorForDim(mdx, 'C')).toBe('{[C].[C].[y]}');
  });

  it('matches dimension names regardless of case, like TM1', () => {
    expect(axisFactorForDim('SELECT {[month].[MONTH].[M1]:[month].[month].[M12]} ON 0 FROM [Cube]', 'Month'))
      .toBe('{[month].[MONTH].[M1]:[month].[month].[M12]}');
  });

  it('tolerates garbage instead of MDX', () => {
    expect(axisFactorForDim('', 'B')).toBeNull();
    expect(axisFactorForDim('kein mdx', 'B')).toBeNull();
  });
});
