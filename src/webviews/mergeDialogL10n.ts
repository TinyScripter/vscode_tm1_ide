// Strings of the shared conflict dialog (webviewClient/_shared/mergeDialog.ts),
// spread into the L10n map of every editor that opens it.
import * as vscode from 'vscode';
import type { L10nMap } from '../webviewClient/_shared/l10n';

export function buildMergeDialogL10n(): L10nMap {
  return {
    mergeTitle: vscode.l10n.t('"{0}" was saved on the server by someone else since you opened it.'),
    mergeHint: vscode.l10n.t('Middle: the result, editable; only it is applied. It already holds what only one side changed (blue: server, green: yours). Red: both changed the same lines; → takes the server\'s version, ← yours, both in turn keep both.'),
    mergeServer: vscode.l10n.t('Server'),
    mergeMine: vscode.l10n.t('Mine'),
    mergeHeader: vscode.l10n.t('Header'),
    mergeResult: vscode.l10n.t('Result'),
    mergeTakeServer: vscode.l10n.t('Take the server\'s version into the result'),
    mergeTakeMine: vscode.l10n.t('Take your version into the result'),
    mergeConflict: vscode.l10n.t('changed on both sides'),
    mergeOpen: vscode.l10n.t('{0} conflict(s) open'),
    mergeNoneOpen: vscode.l10n.t('No open conflicts'),
    mergeOpenConfirm: vscode.l10n.t('{0} conflict(s) still open. Your version stays there. Continue?'),
    mergeCancel: vscode.l10n.t('Cancel'),
    mergeApply: vscode.l10n.t('Apply to Editor'),
    mergeApplySave: vscode.l10n.t('Apply and Save'),
  };
}
