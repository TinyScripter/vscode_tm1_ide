import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import * as vscode from 'vscode';

const proc = (Name: string) => ({ Name, PrologProcedure: '', MetadataProcedure: '', DataProcedure: '', EpilogProcedure: '', Parameters: [], Variables: [] });

// The batch answer carries only the first page: 'b' is missing although it exists.
vi.mock('../../tm1Rest/processApi', () => ({
  listProcesses: vi.fn(),
  PROCESS_FULL_SELECT: 'Name',
  getProcessesFull: vi.fn(async () => new Map([['a', proc('a')]])),
  getProcess: vi.fn(async (_cfg: unknown, name: string) => proc(name)),
}));
vi.mock('../../serverState/state', () => ({ getServerConfig: () => ({}) }));

import { exportSelectedProcessesCommand } from '../../commands/processEditor/loadProcesses';
import { getProcess } from '../../tm1Rest/processApi';

describe('exportSelectedProcessesCommand', () => {
  it('fetches a name the paged batch answer left out instead of reporting HTTP 404', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'proexp-'));
    try {
      (vscode.window as unknown as { showOpenDialog: unknown }).showOpenDialog = vi.fn(async () => [{ fsPath: dir }]);
      const node = (n: string) => ({ nodeType: 'process', meta: { processName: n, serverId: 's' } }) as never;
      await exportSelectedProcessesCommand(undefined, [node('a'), node('b')]);
      expect(readdirSync(dir).sort()).toEqual(['a.pro', 'b.pro']);
      expect(vi.mocked(getProcess).mock.calls.map(c => c[1])).toEqual(['b']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
