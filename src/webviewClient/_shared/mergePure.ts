// Three-way merge for the conflict dialog (mergeDialog.ts): the version the
// editor opened (base), what the user typed since (mine) and what someone else
// saved meanwhile (theirs). Pure, vscode- and monaco-free.
import { diffLines, type LineHunk } from './lineDiff';

/** `base[from, to)` with one side's hunks of that range applied. */
function applyRange(base: string[], from: number, to: number, hunks: LineHunk[]): string[] {
  const out: string[] = [];
  let at = from;
  for (const h of hunks) {
    out.push(...base.slice(at, h.oldStart), ...h.lines);
    at = h.oldEnd;
  }
  out.push(...base.slice(at, to));
  return out;
}

/**
 * One stretch of the merge. `same`: nobody changed it (or both made the same
 * change). `theirs` / `mine`: only that side changed it. `conflict`: both
 * changed overlapping or touching lines differently.
 */
export interface Chunk {
  kind: 'same' | 'theirs' | 'mine' | 'conflict';
  base: string[];
  mine: string[];
  theirs: string[];
  /** 0-based first line of this stretch in the server's text and in the user's. */
  sAt: number;
  mAt: number;
}

/**
 * Line-based diff3, split into stretches in text order. Two changed stretches
 * are always separated by at least one `same` line.
 * shortcut: above the LCS cap of `diffLines` (about 2000 x 2000 lines) a side counts as one whole-text change, so any change of both sides becomes one conflict over the whole section.
 */
export function mergeChunks(base: string[], mine: string[], theirs: string[]): Chunk[] {
  const all = [
    ...diffLines(base, mine).map(h => ({ h, side: 0 })),
    ...diffLines(base, theirs).map(h => ({ h, side: 1 })),
  ].sort((x, y) => x.h.oldStart - y.h.oldStart || x.h.oldEnd - y.h.oldEnd);
  const out: Chunk[] = [];
  let at = 0;
  let s = 0;
  let m = 0;
  const same = (lines: string[]): void => {
    if (!lines.length) { return; }
    const prev = out[out.length - 1];
    if (prev?.kind === 'same') {
      prev.base.push(...lines); prev.mine.push(...lines); prev.theirs.push(...lines);
    } else {
      out.push({ kind: 'same', base: [...lines], mine: [...lines], theirs: [...lines], sAt: s, mAt: m });
    }
    s += lines.length;
    m += lines.length;
  };
  for (let i = 0; i < all.length;) {
    const from = all[i].h.oldStart;
    let to = all[i].h.oldEnd;
    const group = [all[i++]];
    // Touching counts as overlapping: two edits on neighbouring lines are not safe to stack.
    while (i < all.length && all[i].h.oldStart <= to) { to = Math.max(to, all[i].h.oldEnd); group.push(all[i++]); }
    same(base.slice(at, from));
    const b = base.slice(from, to);
    const mineSide = applyRange(base, from, to, group.filter(g => g.side === 0).map(g => g.h));
    const theirSide = applyRange(base, from, to, group.filter(g => g.side === 1).map(g => g.h));
    const sides = new Set(group.map(g => g.side));
    if (sides.size === 2 && mineSide.join('\n') === theirSide.join('\n')) {
      same(mineSide);
    } else {
      const kind = sides.size === 2 ? 'conflict' : sides.has(0) ? 'mine' : 'theirs';
      out.push({ kind, base: b, mine: mineSide, theirs: theirSide, sAt: s, mAt: m });
      s += theirSide.length;
      m += mineSide.length;
    }
    at = to;
  }
  same(base.slice(at));
  return out;
}

/** What the result holds before the user decides: each side's own change; mine where both changed. */
export function initialLines(c: Chunk): string[] {
  return c.kind === 'theirs' ? c.theirs : c.mine;
}

/** Stable text of a value: sorted keys, no ODBC password (the editor never holds the stored one). */
export function canon(v: unknown): string {
  return JSON.stringify(v ?? null, (k, x: unknown) => {
    if (k === 'password') { return undefined; }
    if (x && typeof x === 'object' && !Array.isArray(x)) {
      return Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [c]) => a.localeCompare(c)));
    }
    return x;
  });
}

/**
 * Per whole-value field (a process's parameters, data source, …): does the server's value differ from mine, is the server's
 * the one to take (only it changed the field), and did both change it.
 */
export function mergeHeaderField(base: unknown, mine: unknown, theirs: unknown): { differs: boolean; takeServer: boolean; conflict: boolean } {
  const [b, m, t] = [canon(base), canon(mine), canon(theirs)];
  return { differs: m !== t, takeServer: m === b && t !== b, conflict: m !== b && t !== b && t !== m };
}

