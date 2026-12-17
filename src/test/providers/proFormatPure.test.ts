import { describe, it, expect } from 'vitest';
import { formatProSections } from '../../providers/proFormatPure';
import { formatTi } from '../../tiLogicVisualizer/formatTi';
import { DEFAULT_FORMAT_CONFIG } from '../../tiLogicVisualizer/formatRules';

const fmt = (code: string): string => formatTi(code, DEFAULT_FORMAT_CONFIG);

// x-F1 (E2E 701): the TI formatter ran over the whole .pro and rewrote its records.
const HEAD = ['601,100', '602,"zz_fmt"', '562,"CHARACTERDELIMITED"', '567,","', '588,"."', '589,","'];
const FOOT = ['576,CubeAction=1511\fDataAction=1503\fCubeLogChanges=0', '930,0', '638,1', '804,0', '1217,0', '900,', '901,'];
const PROLOG = ['if(1=1);', "x=1;", 'endif;'];

function pro(prolog: string[], prologHeader = `572,${prolog.length}`, eol = '\r\n'): string {
  return [...HEAD, prologHeader, ...prolog, '573,0', '574,1', 'y=2;', '575,0', ...FOOT].join(eol) + eol;
}

describe('formatProSections', () => {
  it('returns null for text without section headers (a plain .ti)', () => {
    expect(formatProSections('x=1;', fmt)).toBeNull();
  });

  it('keeps every record line byte-identical, form feed and CRLF included', () => {
    const out = formatProSections(pro(PROLOG), fmt)!;
    const lines = out.split('\r\n');
    expect(lines.slice(0, HEAD.length)).toEqual(HEAD);
    expect(out).toContain('567,","\r\n');
    expect(out.endsWith(FOOT.join('\r\n') + '\r\n')).toBe(true);
    expect(out).not.toMatch(/[^\r]\n/);
  });

  it('formats the section bodies', () => {
    const out = formatProSections(pro(PROLOG), fmt)!;
    const expected = fmt(PROLOG.join('\n')).replace(/\n$/, '').split('\n');
    expect(expected.join('\n')).not.toBe(PROLOG.join('\n')); // the sample really changes
    const lines = out.split('\r\n');
    const at = lines.indexOf(`572,${expected.length}`);
    expect(at).toBe(HEAD.length);
    expect(lines.slice(at + 1, at + 1 + expected.length)).toEqual(expected);
  });

  it('rewrites the line count when formatting changes the number of lines', () => {
    const grow = (code: string): string => code + '\n# added';
    const out = formatProSections(pro(PROLOG), grow)!;
    const lines = out.split('\r\n');
    expect(lines[HEAD.length]).toBe(`572,${PROLOG.length + 1}`);
    expect(lines[HEAD.length + PROLOG.length + 1]).toBe('# added');
    expect(lines[HEAD.length + PROLOG.length + 2]).toBe('573,0');
  });

  it('treats a code line that looks like a record as code while the count holds', () => {
    const code = ['x=1;', '930,0'];
    const out = formatProSections(pro(code), c => c)!;
    expect(out).toContain('572,2\r\nx=1;\r\n930,0\r\n573,0');
  });

  it('falls back to the next record when the count does not hold (hand-edited file)', () => {
    const out = formatProSections(pro(PROLOG, '572,1'), c => c.toUpperCase())!;
    expect(out).toContain(`572,3\r\nIF(1=1);\r\nX=1;\r\nENDIF;\r\n573,0`);
  });

  it('leaves an empty section alone', () => {
    const out = formatProSections(pro(PROLOG), c => c)!;
    expect(out).toContain('\r\n573,0\r\n574,1\r\n');
    expect(out).toContain('\r\n575,0\r\n576,');
  });

  it('works on LF files too', () => {
    const out = formatProSections(pro(PROLOG, undefined, '\n'), c => c)!;
    expect(out).toBe(pro(PROLOG, undefined, '\n'));
  });
});
