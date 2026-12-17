import { describe, it, expect, vi } from 'vitest';
import * as vscode from 'vscode';

const lines: string[] = [];
vi.mock('../../utils/outputChannel', () => ({ outputChannel: () => ({ appendLine: (l: string) => lines.push(l) }) }));

import { showBedrockFailures } from '../../commands/bedrock/reportFailures';

describe('showBedrockFailures (w-nonadmin O3)', () => {
  it('toast keeps five lines and names the rest; output gets all', () => {
    const warn = vi.spyOn(vscode.window, 'showWarningMessage').mockResolvedValue(undefined as never);
    const failed = Array.from({ length: 8 }, (_, i) => ({ name: `p${i}`, error: 'x' }));
    showBedrockFailures('sum', failed);
    const text = String(warn.mock.calls[0][0]);
    expect(text).toContain('p4: x');
    expect(text).not.toContain('p5: x');
    expect(text).toContain('3 more');
    expect(lines.filter((l) => l.startsWith('  p'))).toHaveLength(8);
  });
});
