import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as vscode from 'vscode';
import { sendToAgent } from '../utils/agentChat';
import { buildAgentContext, versionAtLeast, type AgentContext } from '../utils/agentContextPure';

const CTX: AgentContext = {
  server: 'Prod', object: 'Process "Load.Sales", section Prolog', language: 'ti',
  code: 'nX = 1;\r\nnY = 2;\r\n', startLine: 4, endLine: 5, unsaved: false,
};

describe('buildAgentContext', () => {
  it('names server, object and lines before the code', () => {
    expect(buildAgentContext(CTX)).toBe(
      'TM1 server: Prod\nProcess "Load.Sales", section Prolog, lines 4-5\n\n```ti\nnX = 1;\nnY = 2;\n```\n');
  });
  it('one line, no server, unsaved changes', () => {
    const text = buildAgentContext({ ...CTX, server: undefined, endLine: 4, unsaved: true });
    expect(text).not.toContain('TM1 server');
    expect(text).toContain(', line 4\n');
    expect(text).toContain('unsaved changes');
  });
  it('the fence outgrows backticks in the code', () => {
    expect(buildAgentContext({ ...CTX, code: '# ```' })).toContain('````ti\n# ```\n````');
  });
});

it('versionAtLeast compares numerically', () => {
  expect(versionAtLeast('2.1.330', '2.1.330')).toBe(true);
  expect(versionAtLeast('2.1.99', '2.1.330')).toBe(false);
  expect(versionAtLeast('2.2.0', '2.1.330')).toBe(true);
  expect(versionAtLeast('', '2.1.330')).toBe(false);
});

describe('sendToAgent', () => {
  const run = vi.fn();
  const write = vi.fn();
  const warn = vi.fn();
  const setup = (target: string, claudeVersion?: string): void => {
    (vscode.workspace as any).getConfiguration = vi.fn(() => ({ get: () => target }));
    (vscode as any).extensions.getExtension = vi.fn(() => claudeVersion ? { packageJSON: { version: claudeVersion } } : undefined);
  };
  beforeEach(() => {
    vi.resetAllMocks();
    (vscode.commands as any).executeCommand = run;
    (vscode.env.clipboard as any).writeText = write;
    (vscode.window as any).showWarningMessage = warn;
    (vscode.window as any).setStatusBarMessage = vi.fn();
    (vscode.env as any).appName = 'Visual Studio Code';
  });
  const text = buildAgentContext(CTX);

  it('auto prefers Claude Code', async () => {
    setup('auto', '2.1.340');
    await sendToAgent('chat', CTX);
    expect(run).toHaveBeenCalledWith('claude-vscode.sidebar.open', { prompt: text });
    expect(write).not.toHaveBeenCalled();
  });
  it('auto without Claude Code fills the VS Code chat without sending', async () => {
    setup('auto');
    await sendToAgent('chat', CTX);
    expect(run).toHaveBeenCalledWith('workbench.action.chat.open', { query: text, isPartialQuery: true });
  });
  it('builtIn wins over an installed Claude Code', async () => {
    setup('builtIn', '2.1.340');
    await sendToAgent('chat', CTX);
    expect(run.mock.calls[0][0]).toBe('workbench.action.chat.open');
  });
  it('a Claude Code too old for a prompt falls back to the clipboard', async () => {
    setup('auto', '2.1.300');
    await sendToAgent('chat', CTX);
    expect(run).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledWith(text);
    expect(warn).toHaveBeenCalled();
  });
  it('a missing chat command falls back to the clipboard', async () => {
    setup('auto');
    run.mockRejectedValue(new Error('command not found'));
    await sendToAgent('chat', CTX);
    expect(write).toHaveBeenCalledWith(text);
  });
  const kiro = (...commands: string[]): void => {
    (vscode.env as any).appName = 'Kiro';
    (vscode.commands as any).getCommands = vi.fn(async () => commands);
  };
  it('Kiro: focuses its chat, then pastes, and never opens the VS Code chat', async () => {
    setup('auto');
    kiro('workbench.action.chat.open', 'kiroAgent.focusChatInput');
    await sendToAgent('chat', CTX);
    expect(write).toHaveBeenCalledWith(text);
    expect(run.mock.calls.map(c => c[0])).toEqual(['kiroAgent.focusChatInput', 'editor.action.clipboardPasteAction']);
  });
  it('Kiro: no paste when the chat cannot be focused', async () => {
    setup('auto');
    kiro('kiroAgent.focusChatInput');
    run.mockRejectedValue(new Error('no'));
    await sendToAgent('chat', CTX);
    expect(run).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(text);
    expect(warn).toHaveBeenCalled();
  });
  it('Kiro without a known focus command: clipboard and a hint', async () => {
    setup('auto');
    kiro('workbench.action.chat.open');
    await sendToAgent('chat', CTX);
    expect(run).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });
  it('clipboard never opens a chat', async () => {
    setup('auto', '2.1.340');
    await sendToAgent('clipboard', CTX);
    expect(run).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledWith(text);
    expect(warn).not.toHaveBeenCalled();
  });
});
