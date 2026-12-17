// Pure and without vscode: runs in the host and in the webview bundle of the transaction log.
import { fmtDateTime } from './displayFormat';

/**
 * Render a log timestamp for the screen in the display language, zero-padded
 * throughout so the column aligns under `tabular-nums` (`fmtDateTime`). Until
 * 2026-12 this was a fixed `dd.mm.yyyy hh:mm:ss` in every language (E2E w-de-F9).
 *
 * TM1 11.8 writes `0000-00-00T00:00Z` on log lines that carry no time (the
 * shared-memory banner at the head of the file is one). `new Date` turns that
 * into `Invalid Date`, so it is answered with an empty cell instead.
 *
 * Bundled into the message-log and transaction-log webviews.
 */
export function formatLogTimestamp(raw: string | undefined): string {
  const d = parseLogDate(raw);
  return d ? fmtDateTime(d) : '';
}

function parseLogDate(raw: string | undefined): Date | undefined {
  if (!raw) { return undefined; }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) || d.getFullYear() < 1900 ? undefined : d;
}

/** Local `yyyy-mm-dd hh:mm:ss` for CSV export: the same in every display language. */
export function formatLogTimestampForExport(raw: string | undefined): string {
  const d = parseLogDate(raw);
  if (!d) { return ''; }
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
