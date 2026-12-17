/**
 * Save-name field with a dropdown of the existing views/subsets.
 *
 * Unlike `filterCombo.ts`, which picks from a fixed `<select>`, a save name is
 * free text: a new name is the normal case. So the `<input>` stays what it was —
 * the value carrier every reader of the dialog uses — and this module adds a
 * chevron button and a suggestion list under it:
 *
 * - typing filters the list (autocomplete); no hit, no list;
 * - the chevron, or ArrowDown in a closed field, shows all entries;
 * - ArrowUp/Down move through the list, Enter or a click takes the entry,
 *   Escape closes only the list.
 *
 * Enter without a highlighted row is left alone, so it still saves under the
 * typed name — a suggestion must never replace a new name the user typed.
 *
 * Taking an entry writes `input.value` and dispatches `input`, so the dialog's
 * own name listeners run exactly as for typing; `onPick` then sets what a name
 * alone cannot tell (public and private may share one).
 *
 * The list reuses the `title-combo-*` styles of `filterCombo.ts` and is mounted
 * in <body>, fixed under the field, so the modal box cannot clip it.
 */

import { getL10n } from './l10n';
import { filterNameEntries, type NameEntry } from './nameComboPure';

const L = getL10n();

/** Rows rendered at once; typing narrows the rest. */
const RENDER_CAP = 300;

export interface NameComboOptions {
  /** Read on every render, so a list that arrives while open shows up on `refresh()`. */
  entries: () => readonly NameEntry[];
  groupLabels: { public: string; private: string };
  /** After the picked name is in the field and its `input` event has run. */
  onPick: (entry: NameEntry) => void;
  /** Tooltip of the chevron button. */
  toggleTitle?: string;
}

export interface NameCombo {
  /** Re-render while open (the entry list changed). */
  refresh(): void;
  close(): void;
}

export function attachNameCombo(input: HTMLInputElement, opts: NameComboOptions): NameCombo {
  const wrap = document.createElement('span');
  wrap.className = 'name-combo';
  input.parentNode?.insertBefore(wrap, input);
  wrap.appendChild(input);
  input.classList.add('name-combo-input');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'name-combo-toggle';
  // Not a Tab stop: the field is the control, the chevron a mouse shortcut.
  toggle.tabIndex = -1;
  if (opts.toggleTitle) { toggle.title = opts.toggleTitle; }
  toggle.setAttribute('aria-label', opts.toggleTitle ?? '');
  wrap.appendChild(toggle);

  const pop = document.createElement('div');
  pop.className = 'title-combo-pop name-combo-pop';
  pop.setAttribute('role', 'listbox');
  const list = document.createElement('div');
  list.className = 'title-combo-list';
  pop.appendChild(list);

  let isOpen = false;
  let query = '';
  let shown: NameEntry[] = [];
  /** Highlighted row in `shown`; -1 = none, so Enter saves the typed name. */
  let active = -1;
  /** Set while a pick writes the field, so its `input` event does not reopen the list. */
  let picking = false;

  function items(): HTMLElement[] {
    return Array.from(list.querySelectorAll<HTMLElement>('.title-combo-item'));
  }

  /** Rebuild the rows. Returns false when there is nothing worth showing. */
  function render(): boolean {
    list.textContent = '';
    const all = opts.entries();
    const hits = filterNameEntries(all, query);
    shown = hits.slice(0, RENDER_CAP);
    if (active >= shown.length) { active = -1; }
    if (shown.length === 0) {
      // While typing, no hit just means a new name — no list. The chevron
      // (empty query) answers with an explicit "no matches".
      if (query) { return false; }
      const empty = document.createElement('div');
      empty.className = 'title-combo-empty';
      empty.textContent = L.noMatches;
      list.appendChild(empty);
      return true;
    }
    const current = input.value.trim().toLowerCase();
    const frag = document.createDocumentFragment();
    let group: boolean | null = null;
    shown.forEach((e, i) => {
      if (e.isPrivate !== group) {
        group = e.isPrivate;
        const head = document.createElement('div');
        head.className = 'title-combo-group';
        head.textContent = e.isPrivate ? opts.groupLabels.private : opts.groupLabels.public;
        frag.appendChild(head);
      }
      const item = document.createElement('div');
      item.className = 'title-combo-item';
      item.setAttribute('role', 'option');
      if (e.name.toLowerCase() === current) { item.classList.add('is-current'); }
      if (i === active) { item.classList.add('is-active'); }
      item.textContent = e.label ?? e.name;
      item.title = e.name;
      item.dataset.idx = String(i);
      frag.appendChild(item);
    });
    list.appendChild(frag);
    if (shown.length < hits.length) {
      const more = document.createElement('div');
      more.className = 'title-combo-more';
      more.textContent = `${shown.length} / ${hits.length}`;
      list.appendChild(more);
    }
    return true;
  }

  function scrollIntoView(el: HTMLElement | undefined): void {
    if (!el) { return; }
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight;
    if (top < list.scrollTop) { list.scrollTop = top; }
    else if (bottom > list.scrollTop + list.clientHeight) { list.scrollTop = bottom - list.clientHeight; }
  }

  /** Fixed under the field, as wide as it; flips up when the space below is short. */
  function position(): void {
    const r = wrap.getBoundingClientRect();
    pop.style.left = `${r.left}px`;
    pop.style.width = `${r.width}px`;
    const popH = pop.offsetHeight || 300;
    const below = window.innerHeight - r.bottom;
    if (below < popH + 8 && r.top > below) {
      pop.style.top = '';
      pop.style.bottom = `${window.innerHeight - r.top + 2}px`;
    } else {
      pop.style.bottom = '';
      pop.style.top = `${r.bottom + 2}px`;
    }
  }

  function onScroll(e: Event): void {
    // The list's own scrolling (wheel, keyboard tracking) must not close it.
    const t = e.target as Node | null;
    if (t && pop.contains(t)) { return; }
    close();
  }

  function show(): void {
    if (!render()) { close(); return; }
    if (!isOpen) {
      isOpen = true;
      document.body.appendChild(pop);
      wrap.classList.add('is-open');
      input.setAttribute('aria-expanded', 'true');
      window.addEventListener('resize', close);
      window.addEventListener('scroll', onScroll, true);
    }
    position();
    scrollIntoView(items()[active] ?? list.querySelector<HTMLElement>('.is-current') ?? undefined);
  }

  function close(): void {
    if (!isOpen) { return; }
    isOpen = false;
    active = -1;
    pop.remove();
    wrap.classList.remove('is-open');
    input.setAttribute('aria-expanded', 'false');
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', onScroll, true);
  }

  function showAll(): void {
    query = '';
    active = -1;
    show();
  }

  function move(delta: number): void {
    if (shown.length === 0) { return; }
    const els = items();
    els[active]?.classList.remove('is-active');
    active = active < 0
      ? (delta > 0 ? 0 : shown.length - 1)
      : Math.min(shown.length - 1, Math.max(0, active + delta));
    els[active]?.classList.add('is-active');
    scrollIntoView(els[active]);
  }

  function pick(e: NameEntry): void {
    close();
    picking = true;
    try {
      input.value = e.name;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } finally {
      picking = false;
    }
    opts.onPick(e);
    input.focus();
  }

  input.addEventListener('input', () => {
    if (picking) { return; }
    query = input.value;
    active = -1;
    show();
  });
  input.addEventListener('blur', close);

  // mousedown + preventDefault keeps the focus in the field, so its blur does
  // not close the list before the click lands.
  toggle.addEventListener('mousedown', (e) => { e.preventDefault(); });
  toggle.addEventListener('click', () => {
    if (isOpen) { close(); } else { showAll(); }
    input.focus();
  });
  list.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const idx = (e.target as HTMLElement | null)?.closest<HTMLElement>('.title-combo-item')?.dataset.idx;
    const entry = idx === undefined ? undefined : shown[Number(idx)];
    if (entry) { pick(entry); }
  });

  // Window capture runs before the dialog's own Escape (`escCloses`, document
  // capture) and Enter handlers: a key that belongs to the open list must not
  // also close the dialog or save it.
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (document.activeElement !== input || e.isComposing) { return; }
    let handled = true;
    if (e.key === 'ArrowDown') {
      if (!isOpen) { showAll(); } else { move(1); }
    } else if (e.key === 'ArrowUp' && isOpen) { move(-1); }
    else if (e.key === 'PageDown' && isOpen) { move(10); }
    else if (e.key === 'PageUp' && isOpen) { move(-10); }
    else if (e.key === 'Enter' && isOpen && active >= 0) { pick(shown[active]); }
    else if (e.key === 'Escape' && isOpen) { close(); }
    else {
      handled = false;
      // Enter without a highlighted row: close the list and let the dialog save.
      if (e.key === 'Enter' || e.key === 'Tab') { close(); }
    }
    if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  return {
    refresh: () => { if (isOpen) { show(); } },
    close,
  };
}
