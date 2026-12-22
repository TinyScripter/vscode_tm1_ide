import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as vscode from 'vscode';

vi.mock('../tm1Client', () => ({ apiRequest: vi.fn(), assertOk: vi.fn() }));
// tm1Rest/ modules import tm1Rest/client directly; same doubles there (docs/architecture/import-rules.md).
vi.mock('../tm1Rest/client', async () => await import('../tm1Client'));
vi.mock('../tm1Rest/cubeApi', () => {
  const getCubeRules = vi.fn();
  return {
    getCubeRules,
    // The editor loads text and ETag in one read; the tests set the text via getCubeRules.
    getCubeRulesWithEtag: vi.fn(async (cfg: unknown, cube: string) => ({ rules: await getCubeRules(cfg, cube), etag: 'E1' })),
    updateCubeRules: vi.fn(),
    getCubeDimensionNames: vi.fn(),
    listCubes: vi.fn(),
  };
});
vi.mock('../commands/rule/ruleEditorMonacoWebview', () => ({ getRuleEditorMonacoHtml: vi.fn(() => '<html></html>') }));
vi.mock('../tiLogicVisualizer/rulesLinter', () => ({
  lintRules: vi.fn(() => []),
  lintRulesServer: vi.fn().mockResolvedValue([]),
}));
vi.mock('../providers/fetchNames', () => ({ fetchNames: vi.fn(), onNamesChanged: vi.fn(() => () => {}) }));
vi.mock('../elementQualifier/qualifyElements', () => ({ qualifyElements: vi.fn() }));
vi.mock('../elementQualifier/cubeElementIndex', () => ({
  buildCubeElementIndex: vi.fn(),
  invalidateCubeIndex: vi.fn(),
}));
vi.mock('../commands/serverManager', () => ({
  getServerNameByUrl: vi.fn(() => 'Srv'),
  formatServerLabel: vi.fn(() => 'Srv'),
  getServerIdByUrl: vi.fn(() => ''),
}));
vi.mock('../tm1Rest/dimensionApi', () => ({ listElementAttributeNames: vi.fn() }));
vi.mock('../commands/git/mirror', () => ({
  mirrorRulesAfterSave: vi.fn(),
}));
vi.mock('../tm1Rest/rulesCompile', () => ({ checkRules: vi.fn().mockResolvedValue([]) }));

import { RuleEditorManager } from '../commands/rule/ruleEditor';
import { getCubeRules, getCubeRulesWithEtag, updateCubeRules, getCubeDimensionNames } from '../tm1Rest/cubeApi';
import { Tm1HttpError } from '../tm1Rest/httpError';
import { lintRules, lintRulesServer } from '../tiLogicVisualizer/rulesLinter';
import { fetchNames } from '../providers/fetchNames';
import { qualifyElements } from '../elementQualifier/qualifyElements';
import { buildCubeElementIndex } from '../elementQualifier/cubeElementIndex';
import { checkRules } from '../tm1Rest/rulesCompile';

const CONFIG = { serverUrl: 'http://tm1:8001', username: 'admin', password: 'p', rejectUnauthorized: false, authType: 'Basic' as const };

function fakePanel(): any {
  const panel: any = {
    title: '', viewColumn: 1, visible: true,
    webview: { html: '', onDidReceiveMessage: vi.fn(), postMessage: vi.fn() },
    onDidDispose: vi.fn((cb) => { panel._dispose = cb; }),
    reveal: vi.fn(), dispose: vi.fn(() => panel._dispose?.()),
  };
  return panel;
}
const router = (p: any) => p.webview.onDidReceiveMessage.mock.calls[0][0];
const posted = (p: any) => p.webview.postMessage.mock.calls.map((c: any[]) => c[0]);

// `resetAllMocks` instead of `clearAllMocks`: `clear` only deletes the call lists
// and leaves return values set per test in place — that way `checkRules` from the
// compile-error test leaked into every save test that ran later. Reset restores
// the implementation passed to `vi.fn(impl)`, but NOT chained `mockResolvedValue`
// defaults from the factories: that is why those are set here.
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(vscode.window.createWebviewPanel).mockReset();
  (vscode.window.showWarningMessage as any) = vi.fn();
  (vscode.window.showErrorMessage as any) = vi.fn();
  (vscode.env.clipboard.readText as any) = vi.fn().mockResolvedValue('clip');
  (vscode.env.clipboard.writeText as any) = vi.fn().mockResolvedValue(undefined);
  (lintRules as ReturnType<typeof vi.fn>).mockReturnValue([]);
  (lintRulesServer as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (checkRules as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (getCubeRules as ReturnType<typeof vi.fn>).mockResolvedValue('RULES');
  (getCubeDimensionNames as ReturnType<typeof vi.fn>).mockResolvedValue(['D1']);
  RuleEditorManager.initialize(vscode.Uri.file('/ext'));
  (RuleEditorManager as any)._panels?.clear?.();
});

async function setup() {
  const panel = fakePanel();
  vi.mocked(vscode.window.createWebviewPanel).mockReturnValue(panel as never);
  await RuleEditorManager.open('Sales', CONFIG);
  return { panel, route: router(panel) };
}

describe('RuleEditorManager — message router', () => {
  it('monacoReady — posts initData with rules + dims', async () => {
    const { panel, route } = await setup();
    await route({ type: 'monacoReady' });
    expect(posted(panel)).toContainEqual(expect.objectContaining({
      type: 'initData', cubeName: 'Sales', rulesText: 'RULES', cubeDimensions: ['D1'],
    }));
  });

  it('monacoReady re-hydrates on a webview reload (second monacoReady re-posts initData)', async () => {
    // Regression: the rulesInitSent guard must not suppress the re-hydrate when
    // the webview reloads (re-fires monacoReady) without disposing the panel.
    const { panel, route } = await setup();
    await route({ type: 'monacoReady' });
    (panel.webview.postMessage as ReturnType<typeof vi.fn>).mockClear();
    await route({ type: 'monacoReady' });
    expect(posted(panel)).toContainEqual(expect.objectContaining({
      type: 'initData', cubeName: 'Sales', rulesText: 'RULES', cubeDimensions: ['D1'],
    }));
  });

  it('getCompletions — dimensions context posts dimension names', async () => {
    (fetchNames as ReturnType<typeof vi.fn>).mockResolvedValue(['DimA', 'DimB']);
    const { panel, route } = await setup();
    await route({ type: 'getCompletions', context: 'dimensions' });
    expect(posted(panel)).toContainEqual({ type: 'completions', context: 'dimensions', items: ['DimA', 'DimB'] });
  });

  it('getCompletions — cubes context posts cube names', async () => {
    (fetchNames as ReturnType<typeof vi.fn>).mockResolvedValue(['C1']);
    const { panel, route } = await setup();
    await route({ type: 'getCompletions', context: 'cubes' });
    expect(posted(panel)).toContainEqual({ type: 'completions', context: 'cubes', items: ['C1'] });
  });

  it('requestPaste — posts clipboard text', async () => {
    const { panel, route } = await setup();
    await route({ type: 'requestPaste' });
    expect(posted(panel)).toContainEqual({ type: 'pasteText', text: 'clip' });
  });

  it('sendToAgent — copies the code with server, cube and unsaved note', async () => {
    (vscode.window as any).setStatusBarMessage = vi.fn();
    const { route } = await setup();
    await route({ type: 'codeChanged', code: "['A'] = N: 1;" });
    await route({ type: 'sendToAgent', target: 'clipboard', code: "['A'] = N: 1;", startLine: 1, endLine: 1 });
    const text = vi.mocked(vscode.env.clipboard.writeText).mock.calls[0][0];
    expect(text).toContain('TM1 server: tm1:8001\nCube rules "Sales", line 1\n');
    expect(text).toContain('unsaved changes');
  });

  it('save — clean rules persist and post saveSuccess', async () => {
    const { panel, route } = await setup();
    await route({ type: 'save', rulesText: 'NEW' });
    expect(updateCubeRules).toHaveBeenCalled();
    expect(posted(panel)).toContainEqual({ type: 'saveSuccess' });
  });

  it('save — lint errors prompt modal; cancel posts saveCancelled and skips persist', async () => {
    (lintRules as ReturnType<typeof vi.fn>).mockReturnValue([{ severity: 'error', message: 'bad', line: 0, ruleId: 'x' }]);
    (vscode.window.showWarningMessage as any).mockResolvedValue(undefined); // user dismissed
    const { panel, route } = await setup();
    await route({ type: 'save', rulesText: 'NEW' });
    expect(posted(panel)).toContainEqual({ type: 'saveCancelled' });
    expect(updateCubeRules).not.toHaveBeenCalled();
  });

  it('save — compile errors block save', async () => {
    (checkRules as ReturnType<typeof vi.fn>).mockResolvedValue([{ Message: 'syntax', LineNumber: 2 }]);
    const { panel, route } = await setup();
    await route({ type: 'save', rulesText: 'NEW' });
    expect(posted(panel)).toContainEqual(expect.objectContaining({ type: 'compileResults' }));
    expect(posted(panel)).toContainEqual(expect.objectContaining({ type: 'saveError' }));
    expect(updateCubeRules).not.toHaveBeenCalled();
  });

  it('qualifyElements — posts qualifyResult ok with text + warnings', async () => {
    (buildCubeElementIndex as ReturnType<typeof vi.fn>).mockResolvedValue({});
    (qualifyElements as ReturnType<typeof vi.fn>).mockReturnValue({ text: 'QUAL', warnings: ['w1'] });
    const { panel, route } = await setup();
    await route({ type: 'qualifyElements', code: 'CODE' });
    expect(posted(panel)).toContainEqual({ type: 'qualifyResult', ok: true, text: 'QUAL', warnings: ['w1'] });
  });

  it('qualifyElements — posts qualifyResult not-ok on failure', async () => {
    (buildCubeElementIndex as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('idx'));
    const { panel, route } = await setup();
    await route({ type: 'qualifyElements', code: 'CODE' });
    expect(posted(panel)).toContainEqual(expect.objectContaining({ type: 'qualifyResult', ok: false, message: 'idx' }));
  });

  it('codeChanged — posts synchronous lintResults', async () => {
    (lintRules as ReturnType<typeof vi.fn>).mockReturnValue([{ severity: 'warning', message: 'w', line: 1, ruleId: 'y' }]);
    const { panel, route } = await setup();
    await route({ type: 'codeChanged', code: 'X' });
    expect(posted(panel)).toContainEqual(expect.objectContaining({ type: 'lintResults' }));
  });
});

/**
 * A rule editor holds the rules text it loaded when it opened. Left open after its
 * cube is deleted, a Save writes that old text onto whatever answers to the name —
 * recreate a cube under the same name and the stale panel overwrites it, git mirror
 * included. Deleting a cube therefore has to close its rule editor.
 */
describe('RuleEditorManager.disposePanelForCube', () => {
  async function openFor(cube: string, serverUrl: string): Promise<any> {
    const panel = fakePanel();
    vi.mocked(vscode.window.createWebviewPanel).mockReturnValue(panel as never);
    await RuleEditorManager.open(cube, { ...CONFIG, serverUrl });
    return panel;
  }

  it('closes the panel of exactly that cube on that server', async () => {
    const target = await openFor('Sales', 'http://srv-a:8000');
    const otherCube = await openFor('Costs', 'http://srv-a:8000');
    const otherServer = await openFor('Sales', 'http://srv-b:8000');

    RuleEditorManager.disposePanelForCube('Sales', 'http://srv-a:8000');

    expect(target.dispose).toHaveBeenCalledTimes(1);
    expect(otherCube.dispose).not.toHaveBeenCalled();
    expect(otherServer.dispose).not.toHaveBeenCalled();
  });

  it('does nothing when no panel is open for that cube', async () => {
    const other = await openFor('Costs', 'http://srv-a:8000');
    expect(() => RuleEditorManager.disposePanelForCube('Sales', 'http://srv-a:8000')).not.toThrow();
    expect(other.dispose).not.toHaveBeenCalled();
  });

  it('does not close everything when the server url is empty', async () => {
    const p = await openFor('Sales', 'http://srv-a:8000');
    RuleEditorManager.disposePanelForCube('Sales', '');
    expect(p.dispose).not.toHaveBeenCalled();
  });
});

// E2E w-conc-F1 (2026-12-12): saving overwrote rules someone else had saved
// meanwhile, and re-opening showed the old text. The save now carries the
// cube's ETag; a 412 opens the merge dialog in the webview.
describe('RuleEditorManager — save guard against a foreign save', () => {
  const stale = () => new Tm1HttpError('HTTP 412: precondition failed', 412);
  const rulesWithEtag = vi.mocked(getCubeRulesWithEtag);

  it('saves with the ETag it loaded, then with the one each save returned — no dialog', async () => {
    vi.mocked(updateCubeRules).mockResolvedValueOnce('E2').mockResolvedValueOnce('E3');
    const { panel, route } = await setup();
    await route({ type: 'save', rulesText: 'A' });
    await route({ type: 'save', rulesText: 'B' });
    expect(vi.mocked(updateCubeRules).mock.calls.map(c => c[4])).toEqual(['E1', 'E2']);
    expect(posted(panel).filter((m: { type: string }) => m.type === 'conflictOpen')).toEqual([]);
  });

  it('a 412 whose server text is still the loaded one only moved the ETag: saved again at once', async () => {
    vi.mocked(updateCubeRules).mockRejectedValueOnce(stale()).mockResolvedValueOnce('E3');
    const { panel, route } = await setup();
    rulesWithEtag.mockResolvedValueOnce({ rules: 'RULES', etag: 'E2' });
    await route({ type: 'save', rulesText: 'MINE' });
    expect(vi.mocked(updateCubeRules).mock.calls.map(c => c[4])).toEqual(['E1', 'E2']);
    expect(posted(panel)).toContainEqual({ type: 'saveSuccess' });
  });

  it('a 412 over other text opens the merge dialog and writes nothing; a save resolved against it goes through', async () => {
    vi.mocked(updateCubeRules).mockRejectedValueOnce(stale()).mockResolvedValueOnce('E3');
    const { panel, route } = await setup();
    rulesWithEtag.mockResolvedValueOnce({ rules: 'THEIRS', etag: 'E2' });
    await route({ type: 'save', rulesText: 'MINE' });
    expect(posted(panel)).toContainEqual({ type: 'conflictOpen', cubeName: 'Sales', etag: 'E2', base: 'RULES', server: 'THEIRS' });
    expect(posted(panel)).toContainEqual({ type: 'saveCancelled' });
    expect(updateCubeRules).toHaveBeenCalledTimes(1);

    await route({ type: 'save', rulesText: 'MERGED', resolvedEtag: 'E2' });
    expect(vi.mocked(updateCubeRules).mock.calls[1][2]).toBe('MERGED');
    expect(vi.mocked(updateCubeRules).mock.calls[1][4]).toBe('E2');
    expect(posted(panel)).toContainEqual({ type: 'saveSuccess' });
  });

  it('re-open of a clean editor takes over the foreign save', async () => {
    const { panel } = await setup();
    rulesWithEtag.mockResolvedValueOnce({ rules: 'THEIRS', etag: 'E2' });
    await RuleEditorManager.open('Sales', CONFIG);
    expect(panel.reveal).toHaveBeenCalled();
    // The re-check runs detached from open() (it may wait on an unanswered warning).
    await vi.waitFor(() => expect(posted(panel)).toContainEqual(expect.objectContaining({ type: 'initData', rulesText: 'THEIRS' })));
  });

  it('re-open of an editor with unsaved work only tells, and offers the comparison', async () => {
    const { panel, route } = await setup();
    await route({ type: 'codeChanged', code: 'MINE' });
    rulesWithEtag.mockResolvedValueOnce({ rules: 'THEIRS', etag: 'E2' });
    vi.mocked(vscode.window.showWarningMessage).mockResolvedValueOnce('Show Changes' as never);
    await RuleEditorManager.open('Sales', CONFIG);
    await vi.waitFor(() => expect(posted(panel)).toContainEqual(expect.objectContaining({ type: 'conflictOpen', base: 'RULES', server: 'THEIRS' })));
    expect(posted(panel)).not.toContainEqual(expect.objectContaining({ type: 'initData', rulesText: 'THEIRS' }));
  });
});
