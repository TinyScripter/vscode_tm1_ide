import { describe, it, expect, vi } from 'vitest';

const runInlinePreview = vi.fn();
vi.mock('../../commands/processEditor/previewExec', async (orig) => ({
  ...(await orig<typeof import('../../commands/processEditor/previewExec')>()),
  runInlinePreview: (...a: unknown[]) => runInlinePreview(...a),
}));
vi.mock('../../commands/processEditor/save', () => ({ fetchStoredOdbcPassword: async () => undefined }));

import { handleOdbcPreview } from '../../commands/processEditor/odbcPreview';
import type { Tm1Config } from '../../tm1Rest/transport/types';

// Review F77: the run's own name (made by runInlinePreview) must reach the payload.
describe('handleOdbcPreview: process name', () => {
  it('builds the payload under the name runInlinePreview hands over', async () => {
    runInlinePreview.mockResolvedValue({ status: 'CompletedSuccessfully' });
    const panel = { webview: { postMessage: vi.fn() } } as never;
    await handleOdbcPreview(panel, { dataSource: { Type: 'ODBC', query: 'select 1' }, maxRows: 5 }, 'p', {} as Tm1Config);
    const [, buildBody, opts] = runInlinePreview.mock.calls[0] as [unknown, (n: string) => string, { runNamePrefix: string }];
    expect(opts.runNamePrefix).toBe('}tm1ide_odbcpreview');
    expect((JSON.parse(buildBody('}run_1')) as { Process: { Name: string } }).Process.Name).toBe('}run_1');
  });
});
