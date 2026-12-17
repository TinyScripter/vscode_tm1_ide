import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as vscode from 'vscode';

/**
 * Save guard: the editor saves against the ETag of the version it opened. A
 * colleague's save in between answers 412; the user then merges (nothing is
 * saved, the editor takes their changes) or overwrites (saved against THEIR
 * ETag, so a third save in between is caught again).
 */

vi.mock('../../tm1Client', async () => ({
  apiRequest: vi.fn(), deployProcess: vi.fn(),
  assertOk: (await import('../../tm1Rest/transport/http')).assertOk,
}));
vi.mock('../../tm1Rest/client', async () => await import('../../tm1Client'));
vi.mock('../../tm1Rest/processCompile', () => ({ compileProcess: vi.fn(async () => []) }));
vi.mock('../../commands/git/mirror', () => ({ mirrorProcessAfterSave: vi.fn() }));

import { handleMonacoSave } from '../../commands/processEditor/save';
import { apiRequest, deployProcess } from '../../tm1Client';
import { Tm1HttpError } from '../../tm1Rest/httpError';
import { _sessions } from '../../commands/processEditor/state';
import { testSession } from '../helpers/processEditorSession';
import type { Tm1Config } from '../../tm1Rest/transport/types';

const CONFIG = { serverUrl: 'http://tm1:8001', username: 'admin', password: 'p', rejectUnauthorized: false, authType: 'Basic' as const } as Tm1Config;
const KEY = '__default__|Sales';
const code = (prolog: string) => ({ prolog, metadata: '', data: '', epilog: '', parameters: [], variables: [], hasSecurity: false });

const mockDeploy = vi.mocked(deployProcess);
let panel: any;
const posted = () => panel.webview.postMessage.mock.calls.map((c: any[]) => c[0]);

beforeEach(() => {
  vi.clearAllMocks();
  mockDeploy.mockReset();
  vi.mocked(vscode.window.showWarningMessage).mockReset();
  (vscode.window as any).setStatusBarMessage = vi.fn();
  panel = { title: '', webview: { postMessage: vi.fn(), onDidReceiveMessage: vi.fn() } };
  _sessions.clear();
  const s = testSession(panel, KEY, 'Sales', '__default__', CONFIG);
  s.code = code('a\nb\nc');
  s.server = { etag: 'E0', code: code('a\nb\nc'), dataSource: { Type: 'None' } };
  s.dirty = true;
  // The server now holds a colleague's version: last line changed.
  vi.mocked(apiRequest).mockImplementation(async () => ({
    statusCode: 200,
    body: JSON.stringify({ '@odata.etag': 'E1', PrologProcedure: 'a\nb\nTHEIRS', MetadataProcedure: '', DataProcedure: '', EpilogProcedure: '', DataSource: { Type: 'None' } }),
  }) as never);
});

const save = () => handleMonacoSave(_sessions.get(KEY)!, { sections: { prolog: 'MINE\nb\nc', metadata: '', data: '', epilog: '' } });
const conflict = () => { throw new Tm1HttpError('PATCH failed: HTTP 412', 412); };

describe('handleMonacoSave — save guard', () => {
  it('sends the opened ETag and keeps the new one', async () => {
    mockDeploy.mockResolvedValueOnce('E2' as never);
    expect(await save()).toBe(true);
    expect(mockDeploy.mock.calls[0][8]).toBe('E0');
    expect(_sessions.get(KEY)!.server).toMatchObject({ etag: 'E2', code: { prolog: 'MINE\nb\nc' } });
  });

  it('opens the conflict dialog with the server version instead of overwriting', async () => {
    mockDeploy.mockImplementationOnce(conflict as never);
    expect(await save()).toBe(false);
    expect(mockDeploy).toHaveBeenCalledTimes(1);
    const open = posted().find((m: any) => m.type === 'conflictOpen');
    expect(open).toMatchObject({ etag: 'E1', base: { sections: { prolog: 'a\nb\nc' } }, server: { sections: { prolog: 'a\nb\nTHEIRS' } } });
    // Still guarded by the opened version until a save names the one the dialog showed.
    expect(_sessions.get(KEY)!.server?.etag).toBe('E0');
  });

  it('a save resolved in the dialog goes against the server version it showed', async () => {
    mockDeploy.mockImplementationOnce(conflict as never).mockResolvedValueOnce('E3' as never);
    await save();
    const ok = await handleMonacoSave(_sessions.get(KEY)!, { sections: { prolog: 'MINE\nb\nTHEIRS', metadata: '', data: '', epilog: '' }, resolvedEtag: 'E1' });
    expect(ok).toBe(true);
    expect(mockDeploy.mock.calls[1][8]).toBe('E1');
    expect(_sessions.get(KEY)!.server?.etag).toBe('E3');
  });

  it('ignores a resolved ETag the dialog did not show', async () => {
    mockDeploy.mockResolvedValueOnce('E2' as never);
    await handleMonacoSave(_sessions.get(KEY)!, { sections: { prolog: 'x', metadata: '', data: '', epilog: '' }, resolvedEtag: 'E9' });
    expect(mockDeploy.mock.calls[0][8]).toBe('E0');
  });
});
