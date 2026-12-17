import { apiRequest } from './client';
import { parseBodySafe } from './parseRest';
import type { Tm1Config } from './transport/types';
import { isOk } from './httpError';
import { cacheScope } from './transport/session';

export interface MessageLogEntry {
  timestamp: string;
  level: string;
  message: string;
}

interface RawLogEntry {
  TimeStamp?: string;
  Timestamp?: string;
  Message?: string;
  Text?: string;
  Level?: string;
}

/**
 * A newest-first log query read over its delta link. The full query sorts the
 * whole log on the server — 1.7 s on 781k rows (11.8, 2026-12-06) — while the
 * link TM1 issues for it (`Prefer: odata.track-changes`) answers in ~2 ms with
 * every row written since, oldest first, and carries the query's
 * `$filter`/`$select` itself. Fresh rows go on top of the held ones, so the
 * result is what the full query would return now. Measured on 11.8,
 * 2026-12-05: the answer carries no follow-up link, the list only grows, and a
 * new row shows up about 2 s after it was written, same as the full query.
 *
 * Shared by the message-log panel (anchor per panel) and the run logs below
 * (anchor per session and query).
 */
export interface DeltaAnchor<T> { key: string; link: string; at: number; base: T[] }

/** The delta list only grows; beyond this many rows one full query starts it over. */
const TAIL_REBASE_ROWS = 500;
/**
 * A link older than this is not asked any more. Bounds what was not measured (log
 * rollover, server restart) and the download after a long hidden spell, at the
 * price of one sorted query per five minutes.
 */
const TAIL_MAX_AGE_MS = 5 * 60_000;

/** The request header that makes a full query hand out its delta link. */
export const TRACK_CHANGES = { Prefer: 'odata.track-changes' } as const;

/**
 * Rows of the full query now, from a held anchor for `key`: `undefined` when
 * there is none, it is too old, the link is refused (a timeout included) or
 * the list grew too long — then the caller runs the full query.
 */
export async function readOverDelta<T>(
  held: DeltaAnchor<T> | undefined, key: string, top: number, timeoutMs: number | undefined, config: Tm1Config,
): Promise<T[] | undefined> {
  if (!held || held.key !== key || Date.now() - held.at >= TAIL_MAX_AGE_MS) { return undefined; }
  const delta = await apiRequest('GET', held.link, undefined, timeoutMs, config).catch(() => undefined);
  if (!delta || !isOk(delta)) { return undefined; }
  const fresh = parseBodySafe<{ value?: T[] }>(delta, {}).value ?? [];
  return fresh.length <= TAIL_REBASE_ROWS ? [...fresh.reverse(), ...held.base].slice(0, top) : undefined;
}

/**
 * The anchor a full answer offers, taken at `at` (before the request). None
 * without a link, and none for a bare link under a filtered query: it would
 * mix in unfiltered rows (11.8 embeds the filter; other builds unmeasured).
 * Appending the filter to the link again is HTTP 400 "Unsupported token".
 */
export function anchorOf<T>(key: string, filtered: boolean, base: T[], link: string | undefined, at: number): DeltaAnchor<T> | undefined {
  return link && (!filtered || link.includes('$filter')) ? { key, link, at, base } : undefined;
}

const _anchors = new Map<string, DeltaAnchor<unknown>>();

/**
 * Newest-first rows of `query` (which sorts newest first and ends its window
 * with `$top=top`): from the held delta link when it still answers, else one
 * full query that re-anchors. `undefined` on a refused full query.
 */
export async function recentRowsOverDelta<T>(query: string, top: number, timeoutMs: number, config: Tm1Config): Promise<T[] | undefined> {
  const key = `${cacheScope(config)}\u0000${query}`;
  const fromLink = await readOverDelta(_anchors.get(key) as DeltaAnchor<T> | undefined, key, top, timeoutMs, config);
  if (fromLink) { return fromLink; }
  _anchors.delete(key);
  const at = Date.now();
  const res = await apiRequest('GET', query, undefined, timeoutMs, config, TRACK_CHANGES);
  if (!isOk(res)) { return undefined; }
  const parsed = parseBodySafe<{ value?: T[]; '@odata.deltaLink'?: string }>(res, {});
  const base = parsed.value ?? [];
  const anchor = anchorOf(key, query.includes('$filter'), base, parsed['@odata.deltaLink'], at);
  if (anchor) { _anchors.set(key, anchor); }
  return base;
}

/**
 * Message-log entries since `since` whose Message contains the (lowercased)
 * process name. Returns chronologically ordered; [] on non-2xx.
 */
export async function fetchProcessMessageLog(
  processName: string,
  since: Date,
  top = 200,
  config: Tm1Config,
): Promise<MessageLogEntry[]> {
  const entries = await recentRowsOverDelta<RawLogEntry>(`MessageLogEntries?$orderby=TimeStamp desc&$top=${top}`, top, 10000, config);
  if (!entries) { return []; }
  const sinceMs = since.getTime();
  const nameLower = processName.toLowerCase();
  return entries
    .filter(e => {
      const ts = e.TimeStamp ?? e.Timestamp ?? '';
      const entryMs = ts ? new Date(ts).getTime() : 0;
      const msg = (e.Message ?? e.Text ?? '').toLowerCase();
      return entryMs >= sinceMs && msg.includes(nameLower);
    })
    .reverse()
    .map(e => ({
      timestamp: e.TimeStamp ?? e.Timestamp ?? '',
      level: (e.Level ?? '').toUpperCase(),
      message: e.Message ?? e.Text ?? '',
    }));
}
