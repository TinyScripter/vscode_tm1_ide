import { describe, it, expect } from 'vitest';
import { validateTestName } from '../../../commands/tiTest/promptPure';

describe('validateTestName', () => {
  it('rejects undefined as empty', () => {
    expect(validateTestName(undefined, [])).toBe('empty');
  });

  it('rejects empty string', () => {
    expect(validateTestName('', [])).toBe('empty');
  });

  it('rejects whitespace-only as empty (after trim)', () => {
    expect(validateTestName('   ', [])).toBe('empty');
  });

  it('rejects forward slash', () => {
    expect(validateTestName('a/b', [])).toBe('slash');
  });

  it('rejects backslash', () => {
    expect(validateTestName('a\\b', [])).toBe('slash');
  });

  it('rejects single dot', () => {
    expect(validateTestName('.', [])).toBe('dots');
  });

  it('rejects double dot', () => {
    expect(validateTestName('..', [])).toBe('dots');
  });

  it('rejects exact duplicate sibling', () => {
    expect(validateTestName('MyTest', ['Other', 'MyTest'])).toBe('exists');
  });

  it('rejects duplicate case-insensitively', () => {
    expect(validateTestName('mytest', ['MyTest'])).toBe('exists');
  });

  it('accepts unique name', () => {
    expect(validateTestName('FreshOne', ['Other'])).toBeUndefined();
  });

  it('accepts trimmed unique name when surrounded by whitespace', () => {
    expect(validateTestName('  FreshOne  ', ['Other'])).toBeUndefined();
  });

  it('accepts unique name against empty siblings list', () => {
    expect(validateTestName('Anything', [])).toBeUndefined();
  });
  it('refuses what Windows forbids in a folder name', () => {
    expect(validateTestName('a:b', [])).toBe('chars');
    expect(validateTestName('a?b', [])).toBe('chars');
    expect(validateTestName('name.', [])).toBe('trailing');
    expect(validateTestName('CON', [])).toBe('reserved');
    expect(validateTestName('nul.txt', [])).toBe('reserved');
    expect(validateTestName('console', [])).toBeUndefined();
  });
});
