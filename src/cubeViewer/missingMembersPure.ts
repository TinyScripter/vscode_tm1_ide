// What to drop when TM1 answers a cube viewer refresh with "member not found"
// because an element of the selection was deleted on the server (E2E w-conc-F5).
// Pure: the caller reads the element names that still exist, once per dimension.
import type { ViewDimSelection } from './viewTypes';
import { normalizeElementName } from '../utils/tm1ElementName';

export interface MissingMembersFix {
  /** The selection without the deleted names. */
  sel: Record<string, ViewDimSelection>;
  /** Title assignments with a deleted element replaced. */
  titles: Record<string, string>;
  /** The deleted names, for the message. */
  removed: string[];
  /** Axis dimensions whose explicit selection is now empty. */
  emptied: string[];
}

/** Dimensions whose named members the fix has to look up. */
export function dimsToCheck(sel: Record<string, ViewDimSelection>, titles: Record<string, string>): string[] {
  const named = Object.entries(sel).filter(([, s]) => s.kind === 'elements' || s.kind === 'consolidation').map(([d]) => d);
  return [...new Set([...named, ...Object.keys(titles)])];
}

/**
 * `existing` maps a dimension key to its element names now (TM1 compares
 * names ignoring case and spaces); `fallback` gives a replacement title (the
 * hierarchy's default member, else its first element). Undefined when nothing
 * named is missing — the error then has another cause.
 */
export function pruneMissingMembers(
  sel: Record<string, ViewDimSelection>,
  titles: Record<string, string>,
  existing: Record<string, string[]>,
  fallback: Record<string, string | undefined>,
): MissingMembersFix | undefined {
  const norm = normalizeElementName;
  const sets = Object.fromEntries(Object.entries(existing).map(([d, names]) => [d, new Set(names.map(norm))]));
  const gone = (d: string, n: string): boolean => !!sets[d] && !sets[d].has(norm(n));
  const removed: string[] = [];
  const emptied: string[] = [];
  const outSel: Record<string, ViewDimSelection> = { ...sel };
  for (const [d, s] of Object.entries(sel)) {
    if (s.kind === 'elements') {
      const keep = s.names.filter((n) => !gone(d, n));
      if (keep.length === s.names.length) continue;
      removed.push(...s.names.filter((n) => gone(d, n)));
      if (keep.length) { outSel[d] = { kind: 'elements', names: keep }; } else { delete outSel[d]; emptied.push(d); }
    } else if (s.kind === 'consolidation' && gone(d, s.name)) {
      removed.push(s.name);
      delete outSel[d];
      emptied.push(d);
    }
  }
  const outTitles = { ...titles };
  for (const [d, el] of Object.entries(titles)) {
    if (!gone(d, el)) continue;
    removed.push(el);
    const repl = fallback[d];
    if (repl) { outTitles[d] = repl; } else { delete outTitles[d]; }
  }
  return removed.length ? { sel: outSel, titles: outTitles, removed, emptied } : undefined;
}
