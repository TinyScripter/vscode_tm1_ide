import { apiRequest } from './client';
import { assertOk } from './transport/http';
import type { Tm1Config } from './transport/types';
import { isOk } from './httpError';
import { errMsg, errText } from '../utils/errMsg';

const BATCH = 1000;
/** Element security is slow to write (450 cells one by one: 10.6 s on 11.8); give an array room. */
const BATCH_TIMEOUT_MS = 120_000;

/**
 * Writes `items` in arrays of up to `chunk` and returns, per item, whether it
 * was written. TM1 applies an array all-or-nothing (measured 2026-12-06 on
 * 11.8 and 12.5, plain and security cubes), so a rejected array is halved
 * until each bad item is alone — about 2·log2(n) requests per bad item.
 * Lone and rejected items (`false`) are left to the caller, which writes them
 * one by one with its own error text. A thrown request (timeout, network) may
 * still have been applied, so its items come back as a reason string: the
 * caller reports them and must not write them again — a retry would overwrite
 * another user's change made in between without any conflict check.
 */
export async function bisectWrite<T>(
  items: readonly T[], postSlice: (slice: readonly T[]) => Promise<boolean>, chunk = BATCH,
): Promise<Array<boolean | string>> {
  const written: Array<boolean | string> = items.map(() => false);
  const post = async (from: number, to: number): Promise<void> => {
    if (to - from < 2) { return; }
    const ok = await postSlice(items.slice(from, to)).catch((err: unknown) => errMsg(err));
    if (typeof ok === 'string') {
      written.fill(errText('Outcome unknown, not retried: {0}', ok), from, to);
      return;
    }
    if (ok) { written.fill(true, from, to); return; }
    const mid = from + Math.ceil((to - from) / 2);
    await post(from, mid);
    await post(mid, to);
  };
  for (let i = 0; i < items.length; i += chunk) { await post(i, Math.min(i + chunk, items.length)); }
  return written;
}

/** {@link bisectWrite} for `tm1.Update` cell bodies POSTed to `updatePath`. */
export async function postCellsBatched(cfg: Tm1Config, updatePath: string, cells: readonly object[]): Promise<Array<boolean | string>> {
  return bisectWrite(cells, async slice =>
    isOk(await apiRequest('POST', updatePath, JSON.stringify(slice), BATCH_TIMEOUT_MS, cfg)));
}

/**
 * Batched first, then every cell TM1 rejected on its own, `concurrency` at a
 * time — the shape of every security-matrix save. `label` names a change in
 * the error text of its lone write.
 */
export async function writeCellsWithFallback<C>(
  cfg: Tm1Config, updatePath: string, changes: readonly C[], cell: (c: C) => object,
  label: (c: C) => string, concurrency = Number.POSITIVE_INFINITY,
): Promise<{ ok: C[]; errors: Array<{ change: C; reason: string }> }> {
  const written = await postCellsBatched(cfg, updatePath, changes.map(cell));
  const ok = changes.filter((_, i) => written[i] === true);
  const errors: Array<{ change: C; reason: string }> = [];
  changes.forEach((change, i) => { const w = written[i]; if (typeof w === 'string') { errors.push({ change, reason: w }); } });
  const rest = changes.filter((_, i) => written[i] === false);
  const step = Math.min(concurrency, Math.max(rest.length, 1));
  for (let i = 0; i < rest.length; i += step) {
    const slice = rest.slice(i, i + step);
    const settled = await Promise.allSettled(slice.map(async change => {
      const res = await apiRequest('POST', updatePath, JSON.stringify(cell(change)), undefined, cfg);
      assertOk(res, label(change));
    }));
    settled.forEach((r, k) => {
      if (r.status === 'fulfilled') { ok.push(slice[k]); }
      else { errors.push({ change: slice[k], reason: String((r.reason as Error).message ?? r.reason) }); }
    });
  }
  return { ok, errors };
}
