import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type * as vscode from 'vscode';
import '../../commands/processEditor/lifecycle';
import { invalidateCache } from '../../providers/fetchNames';
import { _sessions } from '../../commands/processEditor/state';
import { testSession } from '../helpers/processEditorSession';
import type { Tm1Config } from '../../tm1Rest/transport/types';

/**
 * The server lint runs on a keystroke only: a cube created while its
 * "not found" warning showed kept the warning until the editor was reopened.
 */
const cfgA = { serverUrl: 'http://a', username: 'u', password: '', authType: 'Basic' } as unknown as Tm1Config;
const cfgB = { serverUrl: 'http://b', username: 'u', password: '', authType: 'Basic' } as unknown as Tm1Config;

function fakePanel() {
  const posted: Array<Record<string, unknown>> = [];
  const panel = { webview: { postMessage: (m: Record<string, unknown>) => { posted.push(m); return true; } } };
  return { panel: panel as unknown as vscode.WebviewPanel, posted };
}

describe('process editor lints again when a checked object list changes', () => {
  beforeEach(() => { _sessions.clear(); });
  afterEach(() => { _sessions.clear(); });

  it('asks the panels of that server only, and only for the linted lists', () => {
    const a = fakePanel();
    const b = fakePanel();
    testSession(a.panel, 'http://a|P1', 'P1', 'http://a', cfgA);
    testSession(b.panel, 'http://b|P2', 'P2', 'http://b', cfgB);

    invalidateCache('Cubes', 'http://a');
    invalidateCache('Chores', 'http://a');
    invalidateCache(undefined, 'http://a');

    expect(a.posted).toEqual([{ type: 'relint' }]);
    expect(b.posted).toEqual([]);
  });
});
