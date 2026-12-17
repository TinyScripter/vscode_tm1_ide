import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import * as vscode from 'vscode';

const apiRequest = vi.fn();
vi.mock('../../tm1Rest/client', () => ({
  apiRequest: (...a: unknown[]) => apiRequest(...a),
  assertOk: (res: { statusCode: number }, what: string) => { if (res.statusCode >= 400) { throw new Error(`${what}: ${res.statusCode}`); } },
}));

import { countConsolidated, runCubeExport, type ExportJob } from '../../commands/cubeExport/cubeExportRun';

const cfg = {} as never;
const job: ExportJob = {
  cube: 'C', picks: [{ dim: 'D', hier: 'D', mode: 'leaves' }],
  filters: { skipZero: true, skipConsolidated: false, skipRuleDerived: false },
  sep: ',', header: false, sandbox: '',
};
const onePage = JSON.stringify({ Axes: [{ Tuples: [{ Members: [{ Name: 'a' }] }] }], Cells: [{ Value: 1 }] });

/** Answers ExecuteMDX, $count and pages; `page` may hook in before the page answers. */
function serve(count: string, page?: () => void): void {
  apiRequest.mockImplementation(async (method: string, path: string) => {
    if (method === 'DELETE') { return { statusCode: 204, body: '' }; }
    if (path === 'ExecuteMDX') { return { statusCode: 201, body: JSON.stringify({ ID: 'x' }) }; }
    if (path.includes('$count')) { return { statusCode: 200, body: count }; }
    page?.();
    return { statusCode: 200, body: onePage };
  });
}

let dir: string;
let target: string;
let neighbour: string;
const token = { isCancellationRequested: false, onCancellationRequested: vi.fn(() => ({ dispose: () => undefined })) };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cubeexp-'));
  target = join(dir, 'Umsatz.txt');
  neighbour = `${target}.part`;
  writeFileSync(target, 'old\r\n');
  writeFileSync(neighbour, 'foreign');
  token.isCancellationRequested = false;
  apiRequest.mockReset();
  vi.mocked(vscode.window.withProgress).mockImplementation(async (_o: unknown, task: any) => task({ report: vi.fn() }, token));
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** Only the target and the foreign neighbour remain: no temp file of ours is left behind. */
function expectNoLeftovers(): void {
  expect(readdirSync(dir).sort()).toEqual(['Umsatz.txt', 'Umsatz.txt.part']);
  expect(readFileSync(neighbour, 'utf8')).toBe('foreign');
}

describe('runCubeExport', () => {
  it('writes the target and leaves a foreign .part file untouched', async () => {
    serve('1');
    expect(await runCubeExport(cfg, job, target)).toBe(1);
    expect(readFileSync(target, 'utf8')).toBe('a,1\r\n');
    expectNoLeftovers();
  });

  it('keeps the old file when cancelled while the last page is in flight', async () => {
    serve('1', () => { token.isCancellationRequested = true; });
    expect(await runCubeExport(cfg, job, target)).toBeUndefined();
    expect(readFileSync(target, 'utf8')).toBe('old\r\n');
    expectNoLeftovers();
  });

  it('cancels the running MDX on the server, found by its own thread context', async () => {
    let context = '';
    let fire: () => void = () => undefined;
    token.onCancellationRequested.mockImplementation(((l: () => void) => { fire = l; return { dispose: () => undefined }; }) as never);
    apiRequest.mockImplementation(async (method: string, path: string, _b: unknown, _t: unknown, _c: unknown, headers?: Record<string, string>) => {
      if (path === 'ExecuteMDX') {
        context = headers?.['TM1-SessionContext'] ?? '';
        token.isCancellationRequested = true;
        fire();
        await new Promise(r => setTimeout(r, 10));
        return { statusCode: 500, body: '{"error":{"code":"174","message":"TM1UserException: Cancel"}}' };
      }
      if (path === 'Threads') { return { statusCode: 200, body: JSON.stringify({ value: [{ ID: 7, State: 'Run', Context: context }] }) }; }
      return { statusCode: 204, body: '' };
    });
    expect(await runCubeExport(cfg, job, target)).toBeUndefined();
    expect(context).toMatch(/ run-/);
    expect(apiRequest.mock.calls.some(c => c[1] === 'Threads(7)/tm1.CancelOperation')).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('old\r\n');
    expectNoLeftovers();
  });

  it.each(['', '<html>oops</html>', '-1', '1.5'])('rejects count body %j and keeps the old file', async (body) => {
    serve(body);
    await expect(runCubeExport(cfg, job, target)).rejects.toThrow(/Cell count/);
    expect(readFileSync(target, 'utf8')).toBe('old\r\n');
    expectNoLeftovers();
  });

  it('keeps the finished export when the target cannot be replaced', async () => {
    // A directory in the target's place makes the rename fail, as a file open in Excel does on Windows.
    rmSync(target);
    mkdirSync(target);
    writeFileSync(join(target, 'x'), '');
    serve('1');
    const err = await runCubeExport(cfg, job, target).then(() => undefined, (e: Error) => e);
    const kept = readdirSync(dir).filter(n => n !== 'Umsatz.txt' && n !== 'Umsatz.txt.part');
    expect(kept).toHaveLength(1);
    expect(err?.message).toContain(kept[0]);
    expect(readFileSync(join(dir, kept[0]), 'utf8')).toBe('a,1\r\n');
  });

  it('writes the alias a dimension asks for and asks the server for it', async () => {
    serve('1');
    const page = JSON.stringify({ Axes: [{ Tuples: [{ Members: [{ Name: 'a', Attributes: { Short: 'A' } }] }] }], Cells: [{ Value: 1 }] });
    apiRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'DELETE') { return { statusCode: 204, body: '' }; }
      if (path === 'ExecuteMDX') { return { statusCode: 201, body: JSON.stringify({ ID: 'x' }) }; }
      if (path.includes('$count')) { return { statusCode: 200, body: '1' }; }
      return { statusCode: 200, body: page };
    });
    expect(await runCubeExport(cfg, { ...job, picks: [{ ...job.picks[0], alias: 'Short' }] }, target)).toBe(1);
    expect(readFileSync(target, 'utf8')).toBe('A,1\r\n');
    expect(apiRequest.mock.calls.some(c => String(c[1]).includes('Members($select=Name,Attributes/Short)'))).toBe(true);
  });

  it('accepts a real zero count', async () => {
    serve('0');
    expect(await runCubeExport(cfg, job, target)).toBe(0);
    expect(readFileSync(target, 'utf8')).toBe('');
    expectNoLeftovers();
  });
});

describe('countConsolidated', () => {
  it('counts the members the level-0 filter drops', async () => {
    apiRequest.mockImplementation(async (method: string, _p: string, body: string) => {
      if (method === 'DELETE') { return { statusCode: 204, body: '' }; }
      return { statusCode: 201, body: JSON.stringify({ Ordinal: 1, Cardinality: body.includes('TM1FILTERBYLEVEL') ? 1 : 3 }) };
    });
    expect(await countConsolidated(cfg, { dim: 'D', hier: 'D', mode: 'list', elements: ['a', 'b', 'c'] })).toEqual({ consolidated: 2, total: 3 });
    expect(await countConsolidated(cfg, { dim: 'D', hier: 'D', mode: 'leaves' })).toEqual({ consolidated: 0, total: 0 });
  });
});
