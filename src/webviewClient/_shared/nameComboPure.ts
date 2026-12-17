/**
 * DOM-free part of the save-name combo (`nameCombo.ts`): which existing
 * views/subsets the suggestion list shows for the typed text.
 */

/** An existing object the save dialogs can write back to. */
export interface NameEntry {
  name: string;
  isPrivate: boolean;
  /** Text shown in the list (e.g. with the MDX/dynamic mark); defaults to `name`. */
  label?: string;
}

/**
 * Entries matching `query`, public before private (as the pickers list them).
 *
 * Case-insensitive, like TM1 object names. Within a group, names that START with
 * the query come first, then names that only contain it; the caller's order
 * holds inside each of those. An empty query matches everything — that is the
 * "show all" of the dropdown button.
 */
export function filterNameEntries<T extends NameEntry>(entries: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  const rank = (e: T): number => {
    if (!q) { return 0; }
    const n = e.name.toLowerCase();
    if (n.startsWith(q)) { return 0; }
    return n.includes(q) ? 1 : -1;
  };
  const out: T[] = [];
  for (const priv of [false, true]) {
    for (const r of [0, 1]) {
      for (const e of entries) {
        if (e.isPrivate === priv && rank(e) === r) { out.push(e); }
      }
    }
  }
  return out;
}
