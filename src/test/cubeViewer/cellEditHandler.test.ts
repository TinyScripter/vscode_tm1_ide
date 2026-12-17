import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../commands/cubeViewer/picklistApi', () => ({ resolvePicklist: vi.fn() }));

import { handleCellEditMessage, handleCellEditBulk, cellStillHolds } from '../../commands/cubeViewer/cellEdit';
import * as client from '../../tm1Client';
import { resolvePicklist } from '../../commands/cubeViewer/picklistApi';

describe('handleCellEditMessage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    // `resolvePicklist` is a `vi.fn()` from the `vi.mock` factory, not
    // a `vi.spyOn` — `restoreAllMocks` does NOT reset its call
    // history, otherwise the mock call from the picklist test leaks into the
    // next one.
    (resolvePicklist as ReturnType<typeof vi.fn>).mockReset();
  });

  it('calls updateCells with Dimensions + Coordinates + Value and returns ok=true on 2xx', async () => {
    const post = vi.spyOn(client, 'updateCells').mockResolvedValue({ statusCode: 204, body: '', headers: {} } as any);
    const result = await handleCellEditMessage({
      cubeName: 'P&L',
      dimensions: ['Month', 'Account'],
      coordinates: ['Jan', 'Sales'],
      value: 42,
      ri: 0, ci: 0,
      config: undefined as never,
    });
    expect(post).toHaveBeenCalledWith(
      'P&L',
      [{ Dimensions: ['Month', 'Account'], Coordinates: ['Jan', 'Sales'], Value: 42 }],
      undefined,
    );
    expect(result).toEqual({ ok: true, ri: 0, ci: 0 });
  });

  it('returns ok=false + classified error on 400', async () => {
    vi.spyOn(client, 'updateCells').mockResolvedValue({ statusCode: 400, body: '{"error":{"message":"Bad value"}}' } as any);
    const result = await handleCellEditMessage({
      cubeName: 'C', dimensions: ['D'], coordinates: ['x'], value: 'bad', ri: 1, ci: 2, config: undefined as never,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('validation');
      expect(result.error.message).toContain('Bad value');
      expect(result.ri).toBe(1);
      expect(result.ci).toBe(2);
    }
  });

  it('returns ok=false kind=security on 403', async () => {
    vi.spyOn(client, 'updateCells').mockResolvedValue({ statusCode: 403, body: '{"error":{"message":"denied"}}' } as any);
    const result = await handleCellEditMessage({
      cubeName: 'C', dimensions: ['D'], coordinates: ['x'], value: 1, ri: 0, ci: 0, config: undefined as never,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('security');
  });

  it('catches thrown errors (network) and returns kind=network', async () => {
    vi.spyOn(client, 'updateCells').mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
    const result = await handleCellEditMessage({
      cubeName: 'C', dimensions: ['D'], coordinates: ['x'], value: 1, ri: 0, ci: 0, config: { serverUrl: 'https://tm1host:8010' } as never,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) { expect(result.error.kind).toBe('network'); expect(result.error.message).toContain('refused'); }
  });

  // Fix round 1 (Finding 1): 285 on a cell with a known picklist
  // is interpreted as 'picklist' AND appends the (cached, resolved) allowed
  // values of this definition to the message.
  it('285 with picklistDef: kind picklist, message names the resolved values', async () => {
    vi.spyOn(client, 'updateCells').mockResolvedValue({
      statusCode: 400, body: '{"error":{"code":"285","message":"StringCellUpdateError"}}',
    } as any);
    (resolvePicklist as ReturnType<typeof vi.fn>).mockResolvedValue(['Open', 'Closed', 'Pending']);
    const result = await handleCellEditMessage({
      cubeName: 'C', dimensions: ['D'], coordinates: ['x'], value: 'Nonsense',
      ri: 0, ci: 0, config: undefined as never, picklistDef: 'static:Open:Closed:Pending',
    });
    expect(resolvePicklist).toHaveBeenCalledWith(undefined, 'static:Open:Closed:Pending');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('picklist');
      expect(result.error.message).toContain('Open, Closed, Pending');
    }
  });

  // Without picklistDef, 285 stays unclassified (it can also have other
  // causes) — the old, technical TM1 message stays as it is.
  it('285 without picklistDef: kind stays validation, old message stays as it is', async () => {
    vi.spyOn(client, 'updateCells').mockResolvedValue({
      statusCode: 400, body: '{"error":{"code":"285","message":"StringCellUpdateError"}}',
    } as any);
    const result = await handleCellEditMessage({
      cubeName: 'C', dimensions: ['D'], coordinates: ['x'], value: 'Nonsense', ri: 0, ci: 0, config: undefined as never,
    });
    expect(resolvePicklist).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('validation');
      expect(result.error.message).toContain('StringCellUpdateError');
    }
  });
});

describe('handleCellEditBulk', () => {
  afterEach(() => { vi.restoreAllMocks(); (resolvePicklist as ReturnType<typeof vi.fn>).mockReset(); });
  const targets = [0, 1, 2].map((i) => ({ coordinates: [`e${i}`], value: i, ri: i, ci: 0 }));
  const args = { cubeName: 'C', dimensions: ['D'], targets, config: { serverUrl: 'https://x' } as never };

  it('writes all targets in one updateCells call when TM1 accepts the batch', async () => {
    const post = vi.spyOn(client, 'updateCells').mockResolvedValue({ statusCode: 204, body: '' } as any);
    expect(await handleCellEditBulk(args)).toEqual({ okCount: 3, firstError: null });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][1]).toHaveLength(3);
  });

  it('halves a rejected batch down to the first failing cell and stops there', async () => {
    const bad = { statusCode: 400, body: '{"error":{"message":"bad"}}' } as any;
    const post = vi.spyOn(client, 'updateCells')
      .mockResolvedValueOnce(bad)                                   // [0,1,2]
      .mockResolvedValueOnce(bad)                                   // [0,1]
      .mockResolvedValueOnce({ statusCode: 204, body: '' } as any)  // [0]
      .mockResolvedValueOnce(bad);                                  // [1]
    const r = await handleCellEditBulk(args);
    expect(r.okCount).toBe(1);
    expect(r.firstError?.ri).toBe(1);
    expect(post.mock.calls.map((c) => c[1].length)).toEqual([3, 2, 1, 1]);
  });

  it('a good left half is counted and the search moves right', async () => {
    const bad = { statusCode: 400, body: '{"error":{"message":"bad"}}' } as any;
    vi.spyOn(client, 'updateCells')
      .mockResolvedValueOnce(bad)                                   // [0,1,2]
      .mockResolvedValueOnce({ statusCode: 204, body: '' } as any)  // [0,1]
      .mockResolvedValueOnce(bad);                                  // [2]
    const r = await handleCellEditBulk(args);
    expect(r).toEqual(expect.objectContaining({ okCount: 2 }));
    expect(r.firstError?.ri).toBe(2);
  });

  it('empty targets: no request, tally 0', async () => {
    const post = vi.spyOn(client, 'updateCells');
    expect(await handleCellEditBulk({ ...args, targets: [] })).toEqual({ okCount: 0, firstError: null });
    expect(post).not.toHaveBeenCalled();
  });

  it('carries the tally across chunks: 1,001 targets, the second chunk rejected at its only cell', async () => {
    const many = Array.from({ length: 1001 }, (_, i) => ({ coordinates: [`e${i}`], value: i, ri: i, ci: 0 }));
    const post = vi.spyOn(client, 'updateCells')
      .mockResolvedValueOnce({ statusCode: 204, body: '' } as any)
      .mockResolvedValue({ statusCode: 400, body: '{"error":{"message":"bad"}}' } as any);
    const r = await handleCellEditBulk({ ...args, targets: many });
    expect(post.mock.calls[0][1]).toHaveLength(1000);
    expect(post.mock.calls[1][1]).toEqual([{ Dimensions: ['D'], Coordinates: ['e1000'], Value: 1000 }]);
    expect(r.okCount).toBe(1000);
    expect(r.firstError?.ri).toBe(1000);
  });

  it('a thrown batch (timeout, network) is reported, not replayed', async () => {
    const post = vi.spyOn(client, 'updateCells').mockRejectedValue(new Error('timeout'));
    const r = await handleCellEditBulk(args);
    expect(post).toHaveBeenCalledTimes(1);
    expect(r).toEqual(expect.objectContaining({ okCount: 0 }));
    expect(r.firstError?.error.kind).toBe('network');
  });

  it("the failing cell gets its OWN picklistDef (Del has no value pre-check)", async () => {
    vi.spyOn(client, 'updateCells')
      .mockResolvedValueOnce({ statusCode: 400, body: '{}' } as any)  // [0,1,2]
      .mockResolvedValueOnce({ statusCode: 400, body: '{}' } as any)  // [0,1]
      .mockResolvedValueOnce({ statusCode: 204, body: '' } as any)    // [0]
      .mockResolvedValueOnce({ statusCode: 400, body: '{"error":{"code":"285","message":"StringCellUpdateError"}}' } as any);
    (resolvePicklist as ReturnType<typeof vi.fn>).mockResolvedValue(['X', 'Y']);
    const r = await handleCellEditBulk({
      ...args,
      targets: [
        { coordinates: ['a'], value: '', ri: 0, ci: 0, picklistDef: 'static:1:2' },
        { coordinates: ['b'], value: '', ri: 1, ci: 0, picklistDef: 'static:X:Y' },
        { coordinates: ['c'], value: '', ri: 2, ci: 0 },
      ],
    });
    expect(r.firstError?.error.kind).toBe('picklist');
    expect(resolvePicklist).toHaveBeenCalledWith(expect.anything(), 'static:X:Y');
  });
});

describe('cellStillHolds (undo check, w-conc-F3)', () => {
  it('compares numbers as numbers, an empty cell as 0', () => {
    expect(cellStillHolds(25, 25)).toBe(true);
    expect(cellStillHolds(60, 25)).toBe(false);
    expect(cellStillHolds(null, 0)).toBe(true);
  });
  it('compares strings exactly', () => {
    expect(cellStillHolds('a', 'a')).toBe(true);
    expect(cellStillHolds(0, '')).toBe(true); // 0 is empty to TM1 as well
    expect(cellStillHolds(null, '')).toBe(true); // cleared numeric cell reads back as null (measured)
    expect(cellStillHolds(5, '')).toBe(false);
    expect(cellStillHolds('b', 'a')).toBe(false);
    expect(cellStillHolds(null, '')).toBe(true);
  });
});
