import { describe, it, expect, vi } from 'vitest';

const apiRequest = vi.fn();
vi.mock('../../tm1Rest/client', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
vi.mock('../../tm1Rest/processApi', () => ({ listProcessesFull: async () => [] }));
vi.mock('../../tm1Rest/runStatsApi', () => ({
  fetchProcessRunLog: async () => { throw new Error('log down'); },
}));
vi.mock('../../references/referenceIndexService', () => ({
  fetchAllMdxViews: async (_cfg: unknown, partial: string[]) => { partial.push('views of cube X'); return []; },
}));

import { scanSource } from '../../commands/v12Readiness/scan';

const ok = (body: unknown) => ({ statusCode: 200, body: JSON.stringify(body) });

describe('scanSource reads the server in one wave', () => {
  it('lists the gaps in the report order, whatever order the answers come in', async () => {
    // Chores answer last and fail; cube rules fail at once.
    apiRequest.mockImplementation(async (_m: string, path: string) => {
      if (path.startsWith('Chores')) { await new Promise(r => setTimeout(r, 20)); return { statusCode: 500, body: '' }; }
      if (path === 'Cubes?$select=Name,Rules') { return { statusCode: 500, body: '' }; }
      if (path.startsWith('Configuration')) { return ok({ ProductVersion: '11.8.0' }); }
      return ok({ value: [] });
    });
    const scan = await scanSource(
      {} as never, 'srv',
      { isCancellationRequested: false } as never,
      { report: () => undefined },
    );
    expect(scan.complete).toBe(true);
    expect(scan.gaps).toEqual(['chores', 'views of cube X', 'message log', 'cube rules']);
    expect(scan.productVersion).toBe('11.8.0');
    // Each server read is made once.
    expect(apiRequest.mock.calls.map(c => String(c[1]).split('?')[0]).sort())
      .toEqual(['Chores', 'Configuration', 'Cubes', 'Cubes', 'Dimensions', 'StaticConfiguration']);
  });
});
