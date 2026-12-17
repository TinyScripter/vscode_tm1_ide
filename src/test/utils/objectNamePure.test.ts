import { describe, it, expect } from 'vitest';
import { forbiddenNameChar, checkObjectName, MAX_OBJECT_NAME } from '../../utils/objectNamePure';

describe('checkObjectName', () => {
  it('rejects empty names', () => {
    expect(checkObjectName('  ', [])).toEqual({ level: 'error', code: 'empty' });
  });

  it('accepts what TM1 accepts (measured on v11)', () => {
    for (const n of ['Währung', '日本語', 'a-b.c', 'a]b', 'a}b', '50%', '1Year', 'Ärger', 'My_Dim 2']) {
      expect(checkObjectName(n, []), n).toBeUndefined();
    }
  });

  it('rejects characters TM1 rejects, and ":" (takes v12 down)', () => {
    for (const ch of ['\\', '/', ':', '*', '?', '"', '<', '>', '|', "'", ',', ';', '\t']) {
      expect(checkObjectName(`a${ch}b`, []), JSON.stringify(ch)).toEqual({ level: 'error', code: 'badChar', char: ch });
    }
  });

  it('limits length in characters, not bytes', () => {
    expect(checkObjectName('a'.repeat(MAX_OBJECT_NAME), [])).toBeUndefined();
    expect(checkObjectName('a'.repeat(MAX_OBJECT_NAME + 1), [])?.code).toBe('tooLong');
    expect(checkObjectName('日'.repeat(MAX_OBJECT_NAME), [])).toBeUndefined();
  });

  it('rejects duplicates case-insensitively', () => {
    expect(checkObjectName(' YEAR ', ['year'])?.code).toBe('exists');
  });

  it('warns, but does not block, on control prefix and rule characters', () => {
    expect(checkObjectName('}x', [])).toEqual({ level: 'warning', code: 'controlPrefix' });
    expect(checkObjectName('a!b', [])).toEqual({ level: 'warning', code: 'ruleChar', char: '!' });
    expect(checkObjectName('a@b', [])).toEqual({ level: 'warning', code: 'ruleChar', char: '@' });
  });
});

describe('forbiddenNameChar', () => {
  it('names the first refused character, colon included, and passes the rest', () => {
    expect(forbiddenNameChar('a:b')).toBe(':');
    expect(forbiddenNameChar('a,b;c')).toBe(',');
    expect(forbiddenNameChar('a[b]!@{}&')).toBeUndefined();
  });
});
