// E2E finding w-perf-F1 (2026-12-12): the CSV export of a paged view held only
// the loaded pages (500 of 2000 rows) and said nothing. A partial export now
// asks: load the rest first, export what is loaded, or cancel.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as vscode from 'vscode';

const { saveCsv } = vi.hoisted(() => ({ saveCsv: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../commands/cubeViewer/csv', () => ({ _saveCsvFile: saveCsv }));

import { cubeViewerTable } from '../../commands/cubeViewer/messaging';

function ctx() {
  const postMessage = vi.fn();
  return { postMessage, ctx: { panelKey: 'k', panel: { webview: { postMessage } }, cubeName: 'C', existingViewName: undefined, existingViewIsPrivate: false, config: {} } as any };
}
const partial = { type: 'exportCsv', csv: 'a', cubeName: 'C', loadedRows: 500, totalRows: 2000 } as const;

describe('CSV export of a partly loaded view', () => {
  beforeEach(() => { saveCsv.mockClear(); vi.mocked(vscode.window.showWarningMessage).mockReset(); });

  it('a complete view exports without asking', async () => {
    const { ctx: c } = ctx();
    await cubeViewerTable.exportCsv({ type: 'exportCsv', csv: 'a', cubeName: 'C' }, c);
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    expect(saveCsv).toHaveBeenCalledWith('a', 'C');
  });

  it('asks, naming the row counts; "Load all rows" sends the webview to fetch the rest', async () => {
    vi.mocked(vscode.window.showWarningMessage).mockResolvedValue('Load all rows' as never);
    const { ctx: c, postMessage } = ctx();
    await cubeViewerTable.exportCsv(partial, c);
    expect(String(vi.mocked(vscode.window.showWarningMessage).mock.calls[0][0])).toMatch(/500.*2,?000/);
    expect(postMessage).toHaveBeenCalledWith({ type: 'exportLoadAll' });
    expect(saveCsv).not.toHaveBeenCalled();
  });

  it('"Export loaded rows" saves what is there; a dismissed question saves nothing', async () => {
    vi.mocked(vscode.window.showWarningMessage).mockResolvedValueOnce('Export loaded rows' as never);
    await cubeViewerTable.exportCsv(partial, ctx().ctx);
    expect(saveCsv).toHaveBeenCalledTimes(1);
    vi.mocked(vscode.window.showWarningMessage).mockResolvedValueOnce(undefined as never);
    await cubeViewerTable.exportCsv(partial, ctx().ctx);
    expect(saveCsv).toHaveBeenCalledTimes(1);
  });
});
