import * as vscode from 'vscode';

/**
 * Moves a freshly created panel into its own compact window (no tab bar or
 * menu). The command moves the ACTIVE editor, so a panel created in the
 * background (preserveFocus) stays where it is instead of jumping out later
 * on its first click.
 *
 * Fallback: VS Code builds without auxiliary windows (before 1.87, engines
 * allows 1.85) or without compact mode reject the unknown command, and the
 * panel stays as is.
 */
export function detachToNewWindow(panel: vscode.WebviewPanel): void {
  if (!panel.active) { return; }
  void Promise.resolve(vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow'))
    // Acts on the focused auxiliary window, i.e. the one just created.
    .then(() => vscode.commands.executeCommand('workbench.action.enableCompactAuxiliaryWindow'))
    .catch(() => { /* fallback, see above */ });
}
