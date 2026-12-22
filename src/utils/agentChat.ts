import * as vscode from 'vscode';
import { buildAgentContext, versionAtLeast, type AgentContext } from './agentContextPure';

const CLAUDE_CODE = 'anthropic.claude-code';
/** First version whose `claude-vscode.sidebar.open` accepts a prompt. */
const CLAUDE_CODE_PROMPT_MIN = '2.1.330';

/** Focuses the Kiro chat input; the second id is the one older Kiro versions had. */
const KIRO_FOCUS = ['kiroAgent.focusChatInput', 'kiroAgent.focusContinueInputWithoutClear'];
/** The focus command returns before the chat input really has the focus. */
const KIRO_FOCUS_MS = 300;

/**
 * Kiro has no command that takes a prompt without sending it, so the text goes
 * through the clipboard into the focused input. It stays in the clipboard: a
 * paste that did not arrive cannot be noticed here, the user then presses Ctrl+V.
 */
async function pasteIntoKiro(focusCommand: string, text: string): Promise<void> {
  await vscode.env.clipboard.writeText(text);
  await vscode.commands.executeCommand(focusCommand);
  await new Promise(resolve => setTimeout(resolve, KIRO_FOCUS_MS));
  await vscode.commands.executeCommand('editor.action.clipboardPasteAction');
  vscode.window.setStatusBarMessage(vscode.l10n.t('Pasted into the Kiro chat. If it is missing there, press Ctrl+V.'), 6000);
}

/** Put `text` into the input box of the configured AI chat, without sending it. */
async function prefillChat(text: string): Promise<boolean> {
  const target = vscode.workspace.getConfiguration('tm1').get<string>('aiChat.target', 'auto');
  const claude = vscode.extensions.getExtension(CLAUDE_CODE);
  try {
    if (target === 'claudeCode' || (target === 'auto' && claude)) {
      // An older version opens the chat but silently drops the prompt.
      if (!claude || !versionAtLeast(String(claude.packageJSON?.version ?? ''), CLAUDE_CODE_PROMPT_MIN)) { return false; }
      await vscode.commands.executeCommand('claude-vscode.sidebar.open', { prompt: text });
      return true;
    }
    // Kiro may still know the VS Code chat command, but its own chat is another one.
    if (vscode.env.appName.toLowerCase().includes('kiro')) {
      const known = await vscode.commands.getCommands(true);
      const focus = KIRO_FOCUS.find(id => known.includes(id));
      if (!focus) { return false; }
      await pasteIntoKiro(focus, text);
      return true;
    }
    await vscode.commands.executeCommand('workbench.action.chat.open', { query: text, isPartialQuery: true });
    return true;
  } catch {
    return false;
  }
}

/** Hand editor code to an AI agent: into the chat input box, or into the clipboard. */
export async function sendToAgent(target: 'chat' | 'clipboard', ctx: AgentContext): Promise<void> {
  const text = buildAgentContext(ctx);
  if (target === 'chat' && await prefillChat(text)) { return; }
  await vscode.env.clipboard.writeText(text);
  if (target === 'chat') {
    void vscode.window.showWarningMessage(vscode.l10n.t('The AI chat could not be filled. The code is in the clipboard — paste it into the chat.'));
  } else {
    vscode.window.setStatusBarMessage(vscode.l10n.t('Copied with TM1 context.'), 3000);
  }
}
