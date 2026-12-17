import * as vscode from 'vscode';
import { validateTestName } from './promptPure';

export async function promptForTestName(
  parentAbs: string,
  defaultName: string,
): Promise<string | undefined> {
  let siblings: string[] = [];
  try {
    const fsSync = await import('node:fs');
    const entries = fsSync.readdirSync(parentAbs, { withFileTypes: true });
    siblings = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    /* parent may not exist yet */
  }
  return await vscode.window.showInputBox({
    title: vscode.l10n.t('Test name'),
    value: defaultName,
    prompt: vscode.l10n.t('Will be a subfolder under the selected test folder'),
    ignoreFocusOut: true,
    validateInput: (v) => {
      const problem = validateTestName(v, siblings);
      switch (problem) {
        case undefined: return undefined;
        case 'empty': return vscode.l10n.t('Name must not be empty.');
        case 'slash': return vscode.l10n.t('Slash/backslash not allowed.');
        case 'dots': return vscode.l10n.t('Invalid name.');
        case 'chars': return vscode.l10n.t('Not allowed in a folder name: : * ? " < > | and control characters.');
        case 'trailing': return vscode.l10n.t('The name must not end with a dot or a space.');
        case 'reserved': return vscode.l10n.t('{0} is a reserved name on Windows.', (v ?? '').trim());
        case 'exists': return vscode.l10n.t('Test "{0}" already exists in this folder.', (v ?? '').trim());
      }
    },
  });
}
