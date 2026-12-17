import { describe, it, expect } from 'vitest';
import { filterNameEntries } from '../webviewClient/_shared/nameComboPure';

const E = [
  { name: 'Budget', isPrivate: false },
  { name: 'My Sales', isPrivate: true },
  { name: 'Sales', isPrivate: false },
  { name: 'Default', isPrivate: false },
  { name: 'Sales', isPrivate: true },
  { name: 'Wholesale', isPrivate: false },
];
const names = (r: typeof E): string[] => r.map((e) => `${e.isPrivate ? 'priv' : 'pub'}:${e.name}`);

describe('filterNameEntries', () => {
  it('empty query lists everything, public before private, order kept', () => {
    expect(names(filterNameEntries(E, '  '))).toEqual([
      'pub:Budget', 'pub:Sales', 'pub:Default', 'pub:Wholesale', 'priv:My Sales', 'priv:Sales',
    ]);
  });

  it('matches case-insensitively, prefix hits before substring hits per group', () => {
    expect(names(filterNameEntries(E, 'SAL'))).toEqual([
      'pub:Sales', 'pub:Wholesale', 'priv:Sales', 'priv:My Sales',
    ]);
  });

  it('no hit returns an empty list (a new name)', () => {
    expect(filterNameEntries(E, 'Forecast')).toEqual([]);
  });

  it('keeps extra fields such as the display label', () => {
    const r = filterNameEntries([{ name: 'X', isPrivate: false, label: 'X  {}' }], 'x');
    expect(r[0].label).toBe('X  {}');
  });
});
