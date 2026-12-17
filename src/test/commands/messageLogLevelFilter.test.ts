import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Tm1Config } from '../../tm1Rest/transport/types';

const calls: string[] = [];
let responses: Array<{ statusCode: number; body: string } | Error> = [];

vi.mock('../../tm1Client', () => ({
  apiRequest: vi.fn(async (_m: string, path: string) => {
    calls.push(path);
    const next = responses.shift() ?? { statusCode: 200, body: '{"value":[]}' };
    if (next instanceof Error) { throw next; }
    return next;
  }),
  assertOk: (res: { statusCode: number; body: string }) => {
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(`HTTP ${res.statusCode}: ${res.body}`);
    }
  },
}));
// tm1Rest/ modules import tm1Rest/client directly; same doubles there (docs/architecture/import-rules.md).
vi.mock('../../tm1Rest/client', async () => await import('../../tm1Client'));

import { fetchMessageLogEntries } from '../../commands/messageLog';

const CFG = { serverUrl: 'https://h:1/api/v1', username: 'u', password: 'p', authType: 'basic' } as unknown as Tm1Config;
const ROW = '{"value":[{"Level":"Error","TimeStamp":"2026-08-25T06:11:33.356Z","Message":"m"}]}';

beforeEach(() => {
  calls.length = 0;
  responses = [];
});

describe('fetchMessageLogEntries — server-side level filter', () => {
  it('sends no $filter when none is given, so the plain query is unchanged', async () => {
    responses = [{ statusCode: 200, body: ROW }];
    await fetchMessageLogEntries(100, CFG);
    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toContain('$filter');
    expect(calls[0]).toContain('$top=100');
  });

  it('puts the filter on the wire URL-encoded', async () => {
    responses = [{ statusCode: 200, body: ROW }];
    await fetchMessageLogEntries(200, CFG, { levelFilter: "(Level eq ibm.tm1.api.v1.LogLevel'Error')" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('$top=200');
    expect(decodeURIComponent(calls[0])).toContain("Level eq ibm.tm1.api.v1.LogLevel'Error'");
    // Spaces must not travel raw. Apostrophes may: `encodeURIComponent` leaves
    // them alone and the live 11.8 probe accepted them verbatim in the query.
    expect(calls[0]).not.toMatch(/\$filter=[^&]* /);
    expect(calls[0]).toContain('%20eq%20');
  });

  it('joins the logger filter and the level filter with and', async () => {
    responses = [{ statusCode: 200, body: ROW }];
    await fetchMessageLogEntries(100, CFG, {
      excludedLoggers: ['TM1.Process'],
      levelFilter: "(Level eq ibm.tm1.api.v1.LogLevel'Error')",
    });
    expect(decodeURIComponent(calls[0]))
      .toContain("$filter=(Logger ne 'TM1.Process') and (Level eq ibm.tm1.api.v1.LogLevel'Error')");
  });

  it('keeps the depth window on MATCHING rows: $top rides along with the filter', async () => {
    responses = [{ statusCode: 200, body: ROW }];
    await fetchMessageLogEntries(500, CFG, { levelFilter: "(Level eq ibm.tm1.api.v1.LogLevel'Error')" });
    expect(calls[0]).toMatch(/\$top=500/);
    expect(calls[0]).toContain('$filter');
  });

  it('retries once WITHOUT the filter when the server rejects the enum literal', async () => {
    // Live 11.8 answers a misspelled enum TYPE with HTTP 501 "functionExpr not
    // currently supported" — loud, so one unfiltered retry is safe and degrades
    // to the old shallow-window behaviour instead of an error banner.
    responses = [
      { statusCode: 501, body: '{"error":{"code":"278","message":"functionExpr not currently supported."}}' },
      { statusCode: 200, body: ROW },
    ];
    const out = await fetchMessageLogEntries(100, CFG, { levelFilter: "(Level eq some.other.ns.LogLevel'Error')" });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('$filter');
    expect(calls[1]).not.toContain('$filter');
    expect(out).toHaveLength(1);
  });

  it('does not retry when there was no filter to blame', async () => {
    responses = [{ statusCode: 500, body: 'boom' }];
    await expect(fetchMessageLogEntries(100, CFG)).rejects.toThrow(/500/);
    expect(calls).toHaveLength(1);
  });

  it('still throws when the unfiltered retry also fails', async () => {
    responses = [
      { statusCode: 501, body: 'nope' },
      { statusCode: 500, body: 'boom' },
    ];
    await expect(
      fetchMessageLogEntries(100, CFG, { levelFilter: "(Level eq ibm.tm1.api.v1.LogLevel'Error')" }),
    ).rejects.toThrow(/500/);
    expect(calls).toHaveLength(2);
  });
});

describe('fetchMessageLogEntries — poll over the delta link', () => {
  const row = (m: string) => `{"Level":"Info","TimeStamp":"2026-12-05T20:00:00.000Z","Message":"${m}"}`;
  const full = `{"@odata.deltaLink":"MessageLogEntries/!delta('t1')","value":[${row('b2')},${row('b1')}]}`;

  it('reads only the new rows on the second call and puts them on top, newest first', async () => {
    const tail = {};
    // TM1 puts the query's $filter into the link itself (11.8, 2026-12-07); a
    // second `?$filter=` on top of it is HTTP 400, so the link goes out verbatim.
    const link = "MessageLogEntries/!delta('t1')?$filter=(Level%20eq%20ibm.tm1.api.v1.LogLevel%27Info%27)";
    responses = [{ statusCode: 200, body: `{"@odata.deltaLink":"${link}","value":[${row('b2')},${row('b1')}]}` },
      { statusCode: 200, body: `{"value":[${row('n1')},${row('n2')}]}` }];
    await fetchMessageLogEntries(3, CFG, { levelFilter: "(Level eq ibm.tm1.api.v1.LogLevel'Info')" }, tail);
    const second = await fetchMessageLogEntries(3, CFG, { levelFilter: "(Level eq ibm.tm1.api.v1.LogLevel'Info')" }, tail);

    expect(calls[0]).toContain('$orderby=');
    expect(calls[1]).toBe(link);
    expect(second.map((e) => e.Message)).toEqual(['n2', 'n1', 'b2']);
  });

  it('asks the full query again once the link is five minutes old', async () => {
    const tail = {};
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      responses = [{ statusCode: 200, body: full }, { statusCode: 200, body: full }];
      await fetchMessageLogEntries(3, CFG, {}, tail);
      clock.mockReturnValue(1_000_000 + 5 * 60_000);
      await fetchMessageLogEntries(3, CFG, {}, tail);
      expect(calls[1]).toContain('$orderby=');
    } finally { clock.mockRestore(); }
  });

  it('does not use a bare link under a filter, it would add unfiltered rows', async () => {
    const tail = {};
    responses = [{ statusCode: 200, body: full }, { statusCode: 200, body: full }];
    await fetchMessageLogEntries(3, CFG, { levelFilter: "(Level eq ibm.tm1.api.v1.LogLevel'Info')" }, tail);
    await fetchMessageLogEntries(3, CFG, { levelFilter: "(Level eq ibm.tm1.api.v1.LogLevel'Info')" }, tail);
    expect(calls[1]).toContain('$orderby=');
  });

  it('starts over with the full query when the delta request fails', async () => {
    const tail = {};
    responses = [{ statusCode: 200, body: full }, new Error('timeout'), { statusCode: 200, body: full }];
    await fetchMessageLogEntries(3, CFG, {}, tail);
    const second = await fetchMessageLogEntries(3, CFG, {}, tail);
    expect(calls[1]).toContain('!delta');
    expect(calls[2]).toContain('$orderby=');
    expect(second.map((e) => e.Message)).toEqual(['b2', 'b1']);
  });

  it('asks the full query again when the depth changes or the link is refused', async () => {
    const tail = {};
    responses = [{ statusCode: 200, body: full }, { statusCode: 200, body: full },
      { statusCode: 400, body: '{}' }, { statusCode: 200, body: full }];
    await fetchMessageLogEntries(3, CFG, {}, tail);
    await fetchMessageLogEntries(5, CFG, {}, tail);
    expect(calls[1]).toContain('$top=5');
    await fetchMessageLogEntries(5, CFG, {}, tail);
    expect(calls.slice(2).map((c) => c.includes('!delta'))).toEqual([true, false]);
  });
});
