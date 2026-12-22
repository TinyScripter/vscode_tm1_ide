// "Send to AI chat" / "Copy for AI agent" in the context menu of the process
// and rule editor. The client only sends the selection; the host knows the
// server and the object and builds the text (`utils/agentContextPure.ts`).
import type * as monacoType from 'monaco-editor';
import type { AgentCodeMsg } from './agentProtocol';
import { getL10n } from './l10n';

/**
 * After "Send to AI chat" the host may paste into the chat of the editor (Kiro).
 * If the focus did not get there, that paste would replace the selected code, so
 * pastes are dropped until the user presses a key or clicks in here again.
 */
let hostPasteBlocked = false;

function installHostPasteGuard(): void {
  const release = (): void => { hostPasteBlocked = false; };
  window.addEventListener('keydown', release, true);
  window.addEventListener('pointerdown', release, true);
  // On `window`, so it runs before the paste proxy on `document`.
  window.addEventListener('paste', (e) => {
    if (!hostPasteBlocked) { return; }
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}

export function initAgentActions(
  editor: monacoType.editor.IStandaloneCodeEditor,
  post: (msg: AgentCodeMsg) => void,
): void {
  const L = getL10n();
  installHostPasteGuard();
  const add = (target: AgentCodeMsg['target'], label: string, order: number): void => {
    editor.addAction({
      id: `tm1.agent.${target}`,
      label,
      precondition: 'editorHasSelection',
      contextMenuGroupId: '9_tm1agent',
      contextMenuOrder: order,
      run: () => {
        const sel = editor.getSelection();
        const code = sel && editor.getModel()?.getValueInRange(sel);
        if (!sel || !code) { return; }
        // A selection of whole lines ends at column 1 of the line after them.
        const endLine = sel.endColumn === 1 && sel.endLineNumber > sel.startLineNumber
          ? sel.endLineNumber - 1 : sel.endLineNumber;
        hostPasteBlocked = target === 'chat';
        post({ type: 'sendToAgent', target, code, startLine: sel.startLineNumber, endLine });
      },
    });
  };
  add('chat', L.agentSend, 1);
  add('clipboard', L.agentCopy, 2);
}
