import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiRequest = vi.fn();
vi.mock('../../tm1Rest/client', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));

import { batchRequests, batchError, BATCH_CHUNK } from '../../tm1Rest/batch';

const cfg = {} as any;
const sent = (call: number) => JSON.parse(apiRequest.mock.calls[call][2] as string).requests as Array<Record<string, any>>;
/** Answers every $batch item with `status(id)`, in reverse order, as TM1 may. */
const answerBatch = (status: (id: number) => number) => apiRequest.mockImplementation(async (_m: string, url: string, body: string) => {
  if (url !== '$batch') { return { statusCode: 200, body: 'lone' }; }
  const reqs = JSON.parse(body).requests as Array<{ id: string }>;
  return { statusCode: 200, body: JSON.stringify({ responses: reqs.map(r => ({ id: r.id, status: status(Number(r.id)), body: { error: { message: `item ${r.id}` } } })).reverse() }) };
});

beforeEach(() => { apiRequest.mockReset(); });

describe('batchRequests', () => {
  it('returns one result per item in item order, whatever order the server answers in', async () => {
    answerBatch(id => (id === 1 ? 404 : 204));
    const res = await batchRequests(cfg, ['a', 'b', 'c'].map(n => ({ method: 'DELETE' as const, url: `Processes('${n}')` })));
    expect(res.map(r => r.statusCode)).toEqual([204, 404, 204]);
    expect(batchError(res[1], 'Delete')?.message).toBe('Delete: HTTP 404: item 1');
    expect(batchError(res[0], 'Delete')).toBeUndefined();
  });

  it('sends PATCH with If-Match * and a JSON body, as a lone request would', async () => {
    answerBatch(() => 200);
    await batchRequests(cfg, [{ method: 'PATCH', url: "Processes('a')", body: { PrologProcedure: 'x' } }]);
    expect(sent(0)[0]).toMatchObject({ method: 'PATCH', headers: { 'If-Match': '*', 'Content-Type': 'application/json' }, body: { PrologProcedure: 'x' } });
  });

  it('splits into chunks and reports progress per chunk', async () => {
    answerBatch(() => 204);
    const progress: number[] = [];
    const res = await batchRequests(cfg, Array.from({ length: BATCH_CHUNK + 1 }, (_, i) => ({ method: 'DELETE' as const, url: `P('${i}')` })), d => progress.push(d));
    expect(apiRequest).toHaveBeenCalledTimes(2);
    expect(res).toHaveLength(BATCH_CHUNK + 1);
    expect(progress).toEqual([BATCH_CHUNK, BATCH_CHUNK + 1]);
  });

  it('falls back to one request per item when the server refuses $batch, and does not try $batch again', async () => {
    apiRequest.mockImplementation(async (_m: string, url: string) => (url === '$batch' ? { statusCode: 400, body: '' } : { statusCode: 204, body: '' }));
    const res = await batchRequests(cfg, Array.from({ length: BATCH_CHUNK + 1 }, (_, i) => ({ method: 'DELETE' as const, url: `P('${i}')` })));
    expect(res.every(r => r.statusCode === 204)).toBe(true);
    expect(apiRequest.mock.calls.filter(c => c[1] === '$batch')).toHaveLength(1);
  });

  it.each([
    ['a proxy 504', { statusCode: 504, body: 'Gateway Timeout' }, /HTTP 504/],
    ['a 2xx without per-item results', { statusCode: 200, body: '<html>' }, /without per-item results/],
    ['a 2xx whose JSON is null', { statusCode: 200, body: 'null' }, /without per-item results/],
    ['a 2xx with null items', { statusCode: 200, body: '{"responses":[null]}' }, /no answer for this item/],
  ])('does not resend a chunk after %s: it may have run', async (_label, answer, reason) => {
    apiRequest.mockResolvedValue(answer);
    const res = await batchRequests(cfg, [{ method: 'DELETE', url: "P('a')" }, { method: 'DELETE', url: "P('b')" }]);
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(res.map(r => r.statusCode)).toEqual([0, 0]);
    expect(batchError(res[0], 'Delete')?.message).toMatch(reason);
  });

  // Review F83: a broken answer in a later chunk must not throw away the results of the earlier ones.
  it('keeps the results of earlier chunks when a later answer is broken', async () => {
    let call = 0;
    apiRequest.mockImplementation(async (_m: string, _url: string, body: string) => {
      const reqs = JSON.parse(body).requests as Array<{ id: string }>;
      return call++ === 0
        ? { statusCode: 200, body: JSON.stringify({ responses: reqs.map(r => ({ id: r.id, status: 204 })) }) }
        : { statusCode: 200, body: 'null' };
    });
    const res = await batchRequests(cfg, Array.from({ length: BATCH_CHUNK + 1 }, (_, i) => ({ method: 'DELETE' as const, url: `P('${i}')` })));
    expect(res.slice(0, BATCH_CHUNK).every(r => r.statusCode === 204)).toBe(true);
    expect(res[BATCH_CHUNK].statusCode).toBe(0);
  });

  it('does not resend a chunk whose round trip threw: its outcome is unknown', async () => {
    apiRequest.mockRejectedValue(new Error('timeout'));
    const res = await batchRequests(cfg, [{ method: 'DELETE', url: "P('a')" }, { method: 'DELETE', url: "P('b')" }]);
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(res.map(r => r.statusCode)).toEqual([0, 0]);
    expect(batchError(res[0], 'Delete')?.message).toMatch(/Outcome unknown, not retried: timeout/);
  });
});
