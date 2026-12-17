import { apiRequest } from './client';
import type { Tm1Config } from './transport/types';
import { errMsg, errText } from '../utils/errMsg';
import { assertOk } from './transport/http';
import { isOk } from './httpError';
import { parseBodySafe } from './parseRest';

export interface BatchItem {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Relative to the service root, as for `apiRequest` (`Processes('x')`). */
  url: string;
  /** Sent as JSON. */
  body?: unknown;
  headers?: Record<string, string>;
}

export interface BatchResult { statusCode: number; body: string }

/** One round trip per this many items; also the step of `onProgress`. */
export const BATCH_CHUNK = 50;
/** A chunk of process writes compiles every process on the server: give it room. */
const BATCH_TIMEOUT_MS = 300_000;

/**
 * Sends `items` as OData JSON `$batch` requests, `BATCH_CHUNK` per round trip, and
 * returns one `{statusCode, body}` per item, in order.
 *
 * Measured on 11.8 and v12 (2026-12-13): only the JSON form is accepted, each
 * item gets its own status, a failed item does not stop the rest, and the
 * order is kept — so this is N separate requests in one round trip, not a
 * transaction. 200 PATCH at 50 ms RTT: 8.7 s one by one, 0.33 s batched.
 * But on v12 an item does not see what earlier items of the same batch did
 * (create + delete + read answered `[201, 404, 404]`, 2026-12-14): items that
 * depend on each other go into separate calls.
 *
 * A server or route that refuses `$batch` itself (400, 404, 405, 501: nothing
 * ran) gets the items one by one, as before. Any other failure may come after
 * the chunk was applied — a timeout, a network error, a proxy's 502/504, an
 * answer without per-item results: those items come back with status 0 and
 * the reason, and are not sent again.
 */
export async function batchRequests(
  cfg: Tm1Config, items: readonly BatchItem[], onProgress?: (done: number) => void,
): Promise<BatchResult[]> {
  const out: BatchResult[] = [];
  let batchRefused = false;
  for (let i = 0; i < items.length; i += BATCH_CHUNK) {
    const slice = items.slice(i, i + BATCH_CHUNK);
    const answer = batchRefused ? undefined : await sendBatch(cfg, slice);
    if (answer) {
      out.push(...answer);
    } else {
      batchRefused = true;
      for (const it of slice) { out.push(await sendOne(cfg, it)); }
    }
    onProgress?.(out.length);
  }
  return out;
}

/** Statuses that mean the server refused `$batch` itself, before running any item. */
const BATCH_REFUSED = new Set([400, 404, 405, 501]);

function unknownOutcome(slice: readonly BatchItem[], reason: string): BatchResult[] {
  const body = JSON.stringify({ error: { message: errText('Outcome unknown, not retried: {0}', reason) } });
  return slice.map(() => ({ statusCode: 0, body }));
}

/** Undefined = the server refused `$batch` itself. */
async function sendBatch(cfg: Tm1Config, slice: readonly BatchItem[]): Promise<BatchResult[] | undefined> {
  const requests = slice.map((it, k) => ({
    id: String(k),
    method: it.method,
    url: it.url,
    headers: { ...(it.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...defaultHeaders(it), ...it.headers },
    ...(it.body === undefined ? {} : { body: it.body }),
  }));
  let res;
  try {
    res = await apiRequest('POST', '$batch', JSON.stringify({ requests }), BATCH_TIMEOUT_MS, cfg);
  } catch (err) {
    return unknownOutcome(slice, errMsg(err));
  }
  if (BATCH_REFUSED.has(res.statusCode)) { return undefined; }
  if (!isOk(res)) { return unknownOutcome(slice, errText('$batch answered HTTP {0}', res.statusCode)); }
  // Valid JSON can still be `null` or hold `null` items: neither may throw away the results of earlier slices.
  const responses = parseBodySafe<{ responses?: Array<{ id?: string; status?: number; body?: unknown } | null> } | null>(res, {})?.responses;
  if (!Array.isArray(responses)) { return unknownOutcome(slice, errText('$batch answer without per-item results')); }
  const byId = new Map<string, { id?: string; status?: number; body?: unknown }>();
  for (const r of responses) { if (r !== null && typeof r === 'object') { byId.set(String(r.id), r); } }
  return slice.map((_, k) => {
    const r = byId.get(String(k));
    if (!r || typeof r.status !== 'number') {
      return { statusCode: 0, body: JSON.stringify({ error: { message: errText('Outcome unknown: no answer for this item in the $batch response') } }) };
    }
    const body = r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return { statusCode: r.status, body };
  });
}

async function sendOne(cfg: Tm1Config, it: BatchItem): Promise<BatchResult> {
  try {
    const res = await apiRequest(it.method, it.url, it.body === undefined ? undefined : JSON.stringify(it.body), undefined, cfg, it.headers);
    return { statusCode: res.statusCode, body: res.body };
  } catch (err) {
    return { statusCode: 0, body: JSON.stringify({ error: { message: errMsg(err) } }) };
  }
}

/** What `transport/http.ts` adds to a lone request: `If-Match: *` on a PATCH. */
function defaultHeaders(it: BatchItem): Record<string, string> {
  return it.method === 'PATCH' ? { 'If-Match': '*' } : {};
}

/** The error `assertOk` would throw for this item, or undefined when it succeeded. */
export function batchError(res: BatchResult, context: string): Error | undefined {
  try { assertOk(res, context); return undefined; } catch (err) { return err as Error; }
}
