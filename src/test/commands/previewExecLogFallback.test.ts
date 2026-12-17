import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiRequest = vi.fn();
const apiRequestBinary = vi.fn();
const findLatestErrorLogFile = vi.fn();
vi.mock('../../tm1Rest/client', () => ({
  apiRequest: (...a: unknown[]) => apiRequest(...a),
  apiRequestBinary: (...a: unknown[]) => apiRequestBinary(...a),
}));
vi.mock('../../tm1Rest/executionApi', async (orig) => ({
  ...(await orig<typeof import('../../tm1Rest/executionApi')>()),
  findLatestErrorLogFile: (...a: unknown[]) => findLatestErrorLogFile(...a),
}));

import { runInlinePreview, NO_LOG_NAMED } from '../../commands/processEditor/previewExec';
import type { Tm1Config } from '../../tm1Rest/transport/types';

const cfg = {} as Tm1Config;
const opts = { expandErrorLog: true, runNamePrefix: '}p', label: 't', describeContents: 'rows' };
const NEW = 'TM1ProcessError_20261214100005_2_}p.log';

// Review F77: one shared name let a run read and delete another run's log.
describe('runInlinePreview: a process name of its own per run', () => {
  beforeEach(() => {
    apiRequest.mockReset(); findLatestErrorLogFile.mockReset();
    apiRequest.mockResolvedValue({ statusCode: 201, body: '{"ProcessExecuteStatusCode":"CompletedSuccessfully"}' });
  });

  it('builds the payload and looks up the log under the same fresh name', async () => {
    const built: string[] = [];
    await runInlinePreview(cfg, (name) => { built.push(name); return '{}'; }, opts);
    await runInlinePreview(cfg, (name) => { built.push(name); return '{}'; }, opts);
    expect(built[0]).toMatch(/^\}p_[0-9a-f]{32}$/);
    expect(built[0]).not.toBe(built[1]);
    expect(findLatestErrorLogFile.mock.calls.map(c => c[1])).toEqual([built[0], built[1]]);
  });
});

// Some 11.x servers answer CompletedSuccessfully without ErrorLogFile although
// the run rejected records and wrote the log.
describe('runInlinePreview: server names no error log', () => {
  beforeEach(() => {
    apiRequest.mockReset(); apiRequestBinary.mockReset(); findLatestErrorLogFile.mockReset();
    apiRequest.mockResolvedValue({ statusCode: 201, body: '{"ProcessExecuteStatusCode":"CompletedSuccessfully"}' });
    apiRequestBinary.mockResolvedValue({ statusCode: 200, body: Buffer.from('"1","a",x') });
  });

  it('reads the log that appeared during the run', async () => {
    findLatestErrorLogFile.mockResolvedValueOnce(NEW);
    const run = await runInlinePreview(cfg, () => '{}', opts);
    expect(run?.text).toBe('"1","a",x');
    expect(String(apiRequestBinary.mock.calls[0][1])).toContain('100005_2_');
  });

  it('reports no log when none carries the run name', async () => {
    findLatestErrorLogFile.mockResolvedValue(undefined);
    const run = await runInlinePreview(cfg, () => '{}', opts);
    expect(run).toEqual({ status: 'CompletedSuccessfully', noTextReason: NO_LOG_NAMED });
    expect(apiRequestBinary).not.toHaveBeenCalled();
  });
});
