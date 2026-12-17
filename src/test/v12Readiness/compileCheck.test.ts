import { describe, it, expect, vi, beforeEach } from 'vitest';

const batchRequests = vi.fn();
vi.mock('../../tm1Rest/client', () => ({ apiRequest: vi.fn(async () => ({ statusCode: 200, body: '{"ProductVersion":"12.5.9"}' })) }));
vi.mock('../../tm1Rest/batch', async (orig) => ({ ...(await orig<object>()), batchRequests: (...a: unknown[]) => batchRequests(...a) }));

import { compileOnV12 } from '../../commands/v12Readiness/compileCheck';
import { BATCH_CHUNK } from '../../tm1Rest/batch';

const proc = (name: string) => ({ name, code: { prolog: 'x = 1;', metadata: '', data: '', epilog: '' } });
const syntaxError = (line: number) => ({ statusCode: 201, body: JSON.stringify({ value: [{ Procedure: 'Data', LineNumber: line, Message: 'bad' }] }) });
const clean = { statusCode: 201, body: '{"value":[]}' };
const run = (procs: ReturnType<typeof proc>[], token = { isCancellationRequested: false }) =>
  compileOnV12(procs as never, {} as never, 'srv', token as never, { report: () => { /* no UI */ } });

beforeEach(() => { batchRequests.mockReset(); });

describe('compileOnV12', () => {
  it('maps every answer of a $batch back to its process', async () => {
    batchRequests.mockResolvedValueOnce([clean, syntaxError(3), { statusCode: 400, body: '' }]);
    const r = await run([proc('a'), proc('b'), proc('c')]);
    expect(r).toMatchObject({ version: '12.5.9', checked: 2, notCheckable: ['c'], partial: false });
    expect(r.failures).toEqual([{ process: 'b', section: 'data', line: 2, message: 'bad' }]);
    expect(batchRequests.mock.calls[0][1][0]).toMatchObject({ method: 'POST', url: 'CompileProcess', body: { Process: { DataSource: { Type: 'None' } } } });
  });

  it('stops after ten refused requests in a row, counted across chunks', async () => {
    const procs = Array.from({ length: BATCH_CHUNK + 5 }, (_, i) => proc(`p${i}`));
    const refused = { statusCode: 400, body: '' };
    batchRequests
      .mockResolvedValueOnce(procs.slice(0, BATCH_CHUNK).map((_, i) => (i < BATCH_CHUNK - 5 ? clean : refused)))
      .mockResolvedValueOnce(procs.slice(BATCH_CHUNK).map(() => refused));
    await expect(run(procs)).rejects.toThrow(/10 processes in a row \(last: "p54"\)/);
  });

  it('sends no further chunk after a cancel and reports the result as partial', async () => {
    const token = { isCancellationRequested: false };
    batchRequests.mockImplementation(async (_c: unknown, items: unknown[]) => { token.isCancellationRequested = true; return items.map(() => clean); });
    const r = await run(Array.from({ length: BATCH_CHUNK + 1 }, (_, i) => proc(`p${i}`)), token);
    expect(batchRequests).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ checked: BATCH_CHUNK, partial: true });
  });
});
