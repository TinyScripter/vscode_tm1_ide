import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../tm1Rest/client', () => ({ apiRequest: vi.fn() }));
import { apiRequest } from '../../tm1Rest/client';
import { postCellsBatched } from '../../tm1Rest/cellBatch';

const cfg = {} as never;
const cells = (n: number) => Array.from({ length: n }, (_, i) => ({ Value: i }));

describe('postCellsBatched', () => {
  beforeEach(() => { vi.mocked(apiRequest).mockReset(); });

  it('leaves a single cell to the caller', async () => {
    expect(await postCellsBatched(cfg, 'P', cells(1))).toEqual([false]);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('posts arrays of 1,000 and goes on after a rejected one', async () => {
    // Cell 1000 is bad: the second array is rejected and halved, the third goes through.
    vi.mocked(apiRequest).mockImplementation(async (_m, _p, body) => {
      const sent = JSON.parse(body as string) as Array<{ Value: number }>;
      return { statusCode: sent.some((c) => c.Value === 1000) ? 400 : 204, body: '' } as never;
    });
    const written = await postCellsBatched(cfg, 'P', cells(2500));
    // Halving stops at pairs, so the bad cell's neighbour may come back too.
    expect(written.filter((w) => !w).length).toBeLessThanOrEqual(2);
    expect(written[1000]).toBe(false);
    // 3 arrays + halving down to the lone bad cell (~2·log2(1000)), never one POST per cell.
    expect(vi.mocked(apiRequest).mock.calls.length).toBeLessThan(25);
  });

  it('a thrown request is not split and comes back as unknown, not as retryable', async () => {
    vi.mocked(apiRequest).mockImplementation(() => Promise.reject(new Error('timeout')));
    const written = await postCellsBatched(cfg, 'P', cells(3));
    expect(written.every((w) => typeof w === 'string' && w.includes('timeout'))).toBe(true);
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });
});
