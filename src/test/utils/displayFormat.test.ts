import { describe, it, expect, afterEach } from 'vitest';
import { fmtDateTime, fmtFixed, fmtNumber, fmtTime, setDisplayLanguage } from '../../utils/displayFormat';

const at = new Date(2026, 11, 13, 9, 7, 5);

describe('displayFormat (w-de-F7/F8/F9)', () => {
  afterEach(() => setDisplayLanguage(undefined));

  it('German: 24-hour time, dd.mm.yyyy, dot thousands, comma decimals', () => {
    setDisplayLanguage('de');
    expect(fmtTime(at)).toBe('09:07:05');
    expect(fmtDateTime(at)).toBe('13.12.2026, 09:07:05');
    expect(fmtDateTime(at, false)).toBe('13.12.2026, 09:07');
    expect(fmtNumber(12749863)).toBe('12.749.863');
    expect(fmtNumber(5.333, 2)).toBe('5,33');
    expect(fmtFixed(1.5, 2)).toBe('1,50');
  });

  it('English: still 24-hour (no AM/PM), comma thousands', () => {
    setDisplayLanguage('en');
    expect(fmtTime(at)).toBe('09:07:05');
    expect(fmtTime(at)).not.toMatch(/AM|PM/);
    expect(fmtNumber(12749863)).toBe('12,749,863');
  });

  it('midnight reads 00, never 24 (hourCycle h23, not hour12:false)', () => {
    setDisplayLanguage('en');
    expect(fmtTime(new Date(2026, 0, 1, 0, 5, 9))).toBe('00:05:09');
  });
});
