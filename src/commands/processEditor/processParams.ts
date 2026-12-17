import * as vscode from 'vscode';
import { loadLastParams, saveLastParams } from '../paramMemory';
import { buildFormHtmlStyled, type ParamFormLabels } from './processParamsPure';
import type { TiParam } from '../../utils/proFile';

/** Translate the parameter form's chrome — the pure builder may not use vscode.l10n. */
function paramFormLabels(count: number): ParamFormLabels {
  return {
    cancel: vscode.l10n.t('Cancel'),
    paramCount: vscode.l10n.t('{0} Parameters', String(count)),
    lang: vscode.env.language,
  };
}
import { getNonce } from '../../utils/nonce';
import { WebviewPanelHost } from '../../webviews/webviewPanelHost';
import { registerServerDisposer } from '../../serverState/serverDisposeRegistry';
import { getExtensionContext } from '../../utils/extensionContext';
import { postTo } from '../../webviews/typedPost';
import type { ParamAsk } from '../../webviewClient/_shared/paramPromptProtocol';

/** Extension root; '/' only before activation (unit tests), where no bundle loads anyway. */
const extensionRoot = (): vscode.Uri => getExtensionContext()?.extensionUri ?? vscode.Uri.file('/');

type ParamMsg = { command?: string; values?: Record<string, string> };

/**
 * The window kind (`viewType`) belongs to the host, not to the individual call.
 *
 * Each form carries a running number behind the server URL instead of a fixed key:
 * a parameter form is a wizard, not a single instance per process, and two
 * forms open at the same time are allowed. The URL in front is the handle
 * for `disposePanelsForServer` — there used to be none, and an open form
 * survived the disconnect while the caller kept waiting on it.
 */
const serverHost = new WebviewPanelHost<ParamMsg>('tm1ServerParams', 'Parameters');
let _seq = 0;

/** Closes all open parameter forms for this server (on disconnect). */
export function disposeParamFormsForServer(serverUrl: string): void {
  serverHost.disposePanelsForServer(serverUrl);
}

// Wizard: holds a `Tm1Config` in the closure and waits for input. On
// disconnect it closes, and the waiting caller gets `undefined` — instead
// of a form that asks against a dead server.
registerServerDisposer('paramForms', (url) => disposeParamFormsForServer(url));

type ApiParam = { Name: string; Type: string; Value: string | number; Prompt: string };
type ParamResult = Array<{ Name: string; Value: string | number }>;

/** Server parameters for a form, prefilled with what was entered last time for this process. */
function serverFormParams(apiParams: ApiParam[], serverUrl: string, processName: string): TiParam[] {
  const remembered = loadLastParams(serverUrl, processName);
  return apiParams.map(p => ({
    Name: p.Name,
    Type: p.Type === 'Numeric' ? 1 : 2,
    Value: Object.prototype.hasOwnProperty.call(remembered, p.Name) ? remembered[p.Name] : String(p.Value),
    Prompt: p.Prompt || p.Name,
  }));
}

function formResult(params: TiParam[], values: Record<string, string>): ParamResult {
  return params.map(p => ({
    Name: p.Name,
    Value: p.Type === 1 ? (parseFloat(values[p.Name]) || 0) : (values[p.Name] ?? p.Value),
  }));
}

/** Open overlay prompts per request id; `paramsAnswer` from the editor resolves them. */
const pendingAsks = new Map<string, (values: Record<string, string> | null) => void>();

/** Called by the message handler of a prompting window (process editor, coverage) for `paramsAnswer`. */
export function answerParamAsk(requestId: string, values: Record<string, string> | null): void {
  pendingAsks.get(requestId)?.(values);
}

/**
 * The parameter prompt as an overlay INSIDE the window the run was started
 * from (process editor, coverage), instead of a separate tab (user feedback,
 * 2026-10-28: a second tab for the prompt is counter-intuitive). The window
 * must render `_shared/paramPrompt.ts` on `askParams`. Same prefill and
 * memory as `showServerParameterForm`. Undefined on cancel or when the
 * window is closed while asking.
 */
export async function askParamsInPanel(
  panel: vscode.WebviewPanel,
  processName: string,
  apiParams: ApiParam[],
  submitLabel: string,
  serverUrl: string,
): Promise<ParamResult | undefined> {
  if (apiParams.length === 0) { return []; }
  const params = serverFormParams(apiParams, serverUrl, processName);
  const requestId = `${Date.now()}-${++_seq}`;
  const values = await new Promise<Record<string, string> | null>((resolve) => {
    const closed = panel.onDidDispose(() => finish(null));
    function finish(v: Record<string, string> | null): void {
      pendingAsks.delete(requestId);
      closed.dispose();
      resolve(v);
    }
    pendingAsks.set(requestId, finish);
    void postTo<ParamAsk>(panel.webview, {
      type: 'askParams',
      requestId,
      title: vscode.l10n.t('Parameters: {0}', processName),
      submitLabel,
      cancelLabel: vscode.l10n.t('Cancel'),
      params: params.map(p => ({ name: p.Name, numeric: p.Type === 1, value: String(p.Value ?? ''), prompt: p.Prompt === p.Name ? '' : p.Prompt })),
    });
  });
  if (values === null) { return undefined; }
  await saveLastParams(serverUrl, processName, values);
  return formResult(params, values);
}

/**
 * Shows a parameter form for a server-side process (no local .pro file).
 * Loads parameters from the TM1 REST API, shows a styled form, and returns
 * the parameter values on submit. Returns undefined on cancel.
 */
export async function showServerParameterForm(
  processName: string,
  apiParams: ApiParam[],
  buttonLabel: string,
  serverUrl: string,
): Promise<ParamResult | undefined> {
  if (apiParams.length === 0) { return []; }

  const params = serverFormParams(apiParams, serverUrl, processName);

  return new Promise((resolve) => {
    let submitted = false;
    serverHost.initialize(extensionRoot());
    // No fixed column, and `retainContextWhenHidden` keeps what was typed across a tab switch.
    const panel = serverHost.open({
      key: `${serverUrl}::params#${++_seq}`,
      title: vscode.l10n.t('Parameters: {0}', processName),
      html: (webview, extensionUri) => buildFormHtmlStyled(processName, params, buttonLabel, {
        nonce: getNonce(),
        cspSource: webview.cspSource,
        scriptUri: String(webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'out', 'webview', 'paramForm.js'))),
      }, paramFormLabels(params.length)),
      onDispose: () => { if (!submitted) { resolve(undefined); } },
      onMessage: async (msg) => {
        if (msg.command === 'cancel') {
          panel?.dispose();
          resolve(undefined);
          return;
        }
        if (msg.command === 'submit') {
          submitted = true;
          const values: Record<string, string> = msg.values ?? {};
          panel?.dispose();
          await saveLastParams(serverUrl, processName, values);
          resolve(formResult(params, values));
        }
      },
    });
    if (!panel) { resolve(undefined); }
  });
}
