import { describe, it, expect } from 'vitest';
import { initialLines, mergeChunks, mergeHeaderField } from '../../webviewClient/_shared/mergePure';

const kinds = (c: ReturnType<typeof mergeChunks>) => c.map(x => x.kind);
const result = (c: ReturnType<typeof mergeChunks>) => c.flatMap(initialLines);

describe('mergeChunks', () => {
  it('takes each side\'s own change into the result and says whose it is', () => {
    const c = mergeChunks(['a', 'b', 'c', 'd', 'e'], ['A', 'b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd', 'E', 'f']);
    expect(kinds(c)).toEqual(['mine', 'same', 'theirs']);
    expect(result(c)).toEqual(['A', 'b', 'c', 'd', 'E', 'f']);
  });

  it('marks lines both changed differently as a conflict, holding mine at first', () => {
    const c = mergeChunks(['a', 'b', 'c'], ['a', 'mine', 'c'], ['a', 'theirs', 'c']);
    expect(kinds(c)).toEqual(['same', 'conflict', 'same']);
    expect(c[1]).toMatchObject({ base: ['b'], mine: ['mine'], theirs: ['theirs'], sAt: 1, mAt: 1 });
    expect(result(c)).toEqual(['a', 'mine', 'c']);
  });

  it('treats the same change on both sides as unchanged, and neighbouring changes as a conflict', () => {
    expect(kinds(mergeChunks(['a', 'b'], ['a', 'x'], ['a', 'x']))).toEqual(['same']);
    expect(kinds(mergeChunks(['a', 'b', 'c'], ['A', 'b', 'c'], ['a', 'B', 'c']))).toEqual(['conflict', 'same']);
  });

  it('keeps line positions on both sides across insertions and deletions', () => {
    const c = mergeChunks(['a', 'b', 'c', 'd', 'e'], ['a', 'c', 'd', 'e'], ['a', 'b', 'c', 'd', 'X', 'Y']);
    expect(c.map(x => [x.kind, x.sAt, x.mAt])).toEqual([['same', 0, 0], ['mine', 1, 1], ['same', 2, 1], ['theirs', 4, 3]]);
    expect(result(c)).toEqual(['a', 'c', 'd', 'X', 'Y']);
  });
});

describe('mergeHeaderField', () => {
  it('takes a field only the server changed, flags one both changed, ignores the ODBC password and key order', () => {
    expect(mergeHeaderField([1], [1], [2])).toEqual({ differs: true, takeServer: true, conflict: false });
    expect(mergeHeaderField([1], [3], [2])).toEqual({ differs: true, takeServer: false, conflict: true });
    expect(mergeHeaderField([1], [3], [1])).toEqual({ differs: true, takeServer: false, conflict: false });
    expect(mergeHeaderField(
      { Type: 'ODBC', password: 'x', dsn: 'D' }, { dsn: 'D', Type: 'ODBC' }, { Type: 'ODBC', password: 'x', dsn: 'D' },
    ).differs).toBe(false);
  });
});

