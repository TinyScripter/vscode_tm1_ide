import * as vscode from 'vscode';
import { outputChannel } from '../../utils/outputChannel';

const TOAST_MAX = 5;

/**
 * The warning after an install or update with failures: at most five lines
 * in the toast, every line in the output channel (w-nonadmin O3 — 400
 * failures made a toast taller than the screen).
 */
export function showBedrockFailures(summary: string, failed: ReadonlyArray<{ name: string; error: string }>): void {
  const lines = failed.map((f) => `${f.name}: ${f.error}`);
  const log = outputChannel('TM1 Bedrock');
  log.appendLine(summary);
  for (const l of lines) { log.appendLine(`  ${l}`); }
  const shown = lines.slice(0, TOAST_MAX).join('\n');
  const more = lines.length > TOAST_MAX
    ? '\n' + vscode.l10n.t('…and {0} more (Output › TM1 Bedrock).', lines.length - TOAST_MAX)
    : '';
  void vscode.window.showWarningMessage(summary + '\n\n' + vscode.l10n.t('Errors: {0}', shown + more));
}
