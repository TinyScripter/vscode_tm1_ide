/**
 * Ctrl+PageDown / Ctrl+PageUp select the next / previous visible `.tab`
 * (E2E finding w-kbd-F1, 2026-12-12: the section tabs of the process and rule
 * editors were mouse-only). It clicks the tab, so every editor keeps its own
 * switch logic. Tab inside the code stays indentation.
 *
 * Capture phase on `document`, like the Ctrl+S handlers: Monaco would
 * otherwise see the key first while it has focus.
 */
export function installTabCycleKeys(): void {
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) { return; }
    if (e.key !== 'PageDown' && e.key !== 'PageUp') { return; }
    // A modal (merge dialog, confirm) has its own tab strip; the editor's tabs behind it stay put.
    if (document.querySelector('[aria-modal="true"]')) { return; }
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('.tabs .tab')).filter(t => t.offsetParent !== null);
    if (tabs.length < 2) { return; }
    e.preventDefault();
    e.stopPropagation();
    const at = tabs.findIndex(t => t.classList.contains('active'));
    const step = e.key === 'PageDown' ? 1 : -1;
    tabs[(at + step + tabs.length) % tabs.length].click();
  }, true);
}
