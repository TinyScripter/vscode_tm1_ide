// E2E finding w-input-F1 (2026-12-12): the new-process wizard overwrote an
// existing process without asking, even under a different spelling —
// deployProcess PATCHes whatever answers to the name. Finish now checks the
// name first and keeps the wizard open.
import { describe, it, expect, vi } from 'vitest';
import * as vscode from 'vscode';

const h = vi.hoisted(() => ({
  onMessage: undefined as undefined | ((msg: unknown) => Promise<void>),
  dispose: vi.fn(),
}));

vi.mock('../../webviews/webviewPanelHost', () => ({
  WebviewPanelHost: class {
    initialize(): void { /* no-op */ }
    disposePanelsForServer(): void { /* no-op */ }
    open(args: { onMessage: (msg: unknown) => Promise<void>; onDispose: () => void }) {
      h.onMessage = args.onMessage;
      h.dispose.mockImplementation(() => args.onDispose());
      return { dispose: h.dispose, webview: {} };
    }
  },
}));
vi.mock('../../tm1Rest/processApi', () => ({ processExists: vi.fn() }));
vi.mock('../../tm1Client', () => ({ deployProcess: vi.fn() }));
vi.mock('../../providers/fetchNames', () => ({ fetchNamesOrThrow: vi.fn(async () => []) }));
vi.mock('../../commands/datasource/fetch', () => ({
  fetchViewNames: vi.fn(), fetchSubsetNames: vi.fn(), fetchCubeDimensions: vi.fn(),
  fetchOdbcDataSources: vi.fn(async () => []),
}));
vi.mock('../../serverState/state', () => ({
  getServerConfig: vi.fn(() => ({ serverUrl: 'http://s' })),
  getServerNameByUrl: vi.fn(() => 's'),
  getServerNameByConfig: vi.fn(() => 's'),
  getServerIdByUrl: vi.fn(() => 'id'),
}));
vi.mock('../../commands/processEditor/recentBridge', () => ({ recordProcessOpen: vi.fn() }));

import { newProcessCommand } from '../../commands/processEditor/newProcess';
import { processExists } from '../../tm1Rest/processApi';
import { deployProcess } from '../../tm1Client';

const finish = (name: string) => ({
  command: 'finish',
  data: { name, templateId: null, dsType: 'NULL', params: [], variables: [] },
});

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !cond(); i++) { await new Promise(r => setTimeout(r, 0)); }
}

describe('new-process wizard refuses an existing name', () => {
  it('keeps the wizard open and deploys nothing when the name exists', async () => {
    vi.mocked(processExists).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const editorManager = { openProcess: vi.fn() };
    const storage = { getFiltered: () => [], get: () => undefined };
    const run = newProcessCommand(editorManager as never, storage as never, {} as never, { meta: { serverId: 'id' } });
    await until(() => !!h.onMessage);

    await h.onMessage!(finish('existingprocess'));
    expect(processExists).toHaveBeenCalledWith({ serverUrl: 'http://s' }, 'existingprocess');
    expect(vscode.window.showErrorMessage).toHaveBeenCalled();
    expect(h.dispose).not.toHaveBeenCalled();
    expect(deployProcess).not.toHaveBeenCalled();

    await h.onMessage!(finish('freshName'));
    await run;
    expect(deployProcess).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deployProcess).mock.calls[0][0]).toBe('freshName');
  });
});
