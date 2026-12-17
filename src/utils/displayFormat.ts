// Pure and without vscode: one formatter for dates, times and numbers on
// screen, in the host and in every webview bundle (E2E w-de-F7/F8/F9).
//
// `toLocale*String()` without a locale follows the operating system, not the
// VS Code display language: a German UI on an English OS showed "11:58:35 AM"
// next to "12.12.2026". The host sets the language once from
// `vscode.env.language`; a webview sets it from its shell's `<html lang>` when
// it acquires its API (`_shared/vscodeApi.ts`).
// Exports, the clipboard and values sent to TM1 do not go through here.

let _lang: string | undefined;
// One Intl object per format: building one per call cost 327 ms for 10k log rows, reusing it 9 ms.
const _cache = new Map<string, Intl.DateTimeFormat | Intl.NumberFormat>();

/** Called once per runtime: host on activation, webview on acquiring its API. */
export function setDisplayLanguage(lang: string | undefined): void { _lang = lang; _cache.clear(); }

function lang(): string | undefined { return _lang; }

function cached<T extends Intl.DateTimeFormat | Intl.NumberFormat>(key: string, make: (l: string | undefined) => T): T {
  const l = lang();
  const k = `${l ?? ''}|${key}`;
  let f = _cache.get(k) as T | undefined;
  if (!f) { f = make(l); _cache.set(k, f); }
  return f;
}

/** A number with the display language's grouping and decimal mark. */
export function fmtNumber(n: number, maxFractionDigits?: number): string {
  return cached(`n${maxFractionDigits ?? ''}`, (l) => new Intl.NumberFormat(l, maxFractionDigits === undefined ? undefined : { maximumFractionDigits: maxFractionDigits })).format(n);
}

/** Exactly `digits` decimals, like `toFixed`, so a column keeps its decimal alignment. */
export function fmtFixed(n: number, digits: number): string {
  return cached(`f${digits}`, (l) => new Intl.NumberFormat(l, { minimumFractionDigits: digits, maximumFractionDigits: digits })).format(n);
}

/** Time of day, 24-hour, `09:47:11` (German and English alike). */
export function fmtTime(at: number | string | Date): string {
  return cached('t', (l) => new Intl.DateTimeFormat(l, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })).format(new Date(at));
}

/** Date and time, zero-padded so table columns align; seconds optional. */
export function fmtDateTime(at: number | string | Date, seconds = true): string {
  return cached(seconds ? 'ds' : 'd', (l) => new Intl.DateTimeFormat(l, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}), hourCycle: 'h23',
  })).format(new Date(at));
}
