// Code review 2026-12-12: switching tabs right after Ctrl+S warned "saved by someone else"
// about the user's own save — the PATCH moves the ETag before `session.server` follows it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as vscode from 'vscode';

const { fetchEtag } = vi.hoisted(() => ({ fetchEtag: vi.fn() }));
vi.mock('../../tm1Rest/processApi', () => ({ fetchProcessEtag: fetchEtag, getProcess: vi.fn(), PROCESS_FULL_SELECT: '' }));
vi.mock('../../commands/processEditor/state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../commands/processEditor/state')>()),
  isLive: () => true,
}));

import { checkServerChanged } from '../../commands/processEditor/conflict';

const session = () => ({ processName: 'P', config: {}, dirty: false, server: { etag: 'E1' } }) as never;

describe('checkServerChanged during an own save', () => {
  beforeEach(() => { fetchEtag.mockReset().mockResolvedValue('E2'); vi.mocked(vscode.window.showWarningMessage).mockReset(); });

  it('says nothing and reads nothing while the save is in flight', async () => {
    const s = session() as { saving?: boolean };
    s.saving = true;
    await checkServerChanged(s as never);
    expect(fetchEtag).not.toHaveBeenCalled();
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
  });

  it('a save starting while the ETag is read also silences it', async () => {
    const s = session() as { saving?: boolean };
    fetchEtag.mockImplementation(async () => { s.saving = true; return 'E2'; });
    await checkServerChanged(s as never);
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
  });

  it('a foreign ETag outside a save is still announced', async () => {
    await checkServerChanged(session());
    expect(vscode.window.showWarningMessage).toHaveBeenCalled();
  });
});
