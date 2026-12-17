import * as vscode from 'vscode';
import { homedir } from 'os';
import type { Tm1Config } from '../tm1Rest/transport/types';
import { identityTag } from '../tm1Rest/transport/session';
import { apiRequest, assertOk } from '../tm1Rest/client';
import { parseBody } from '../tm1Rest/parseRest';
import { encodeODataKey } from '../utils/odataKey';
import { isSandboxEnabled, listSandboxes } from '../tm1Rest/sandboxApi';
import { getActiveSandboxName } from '../tm1Rest/sandboxTracker';
import { openDimensionBrowser } from '../commands/dimension/dimensionBrowser';
import { pickFromSelection } from '../cubeExport/cubeExportPure';
import type { L10nMap } from '../webviewClient/_shared/l10n';
import { escapeHtml as esc } from '../utils/escapeHtml';
import type { ToClient, ToHost } from '../cubeExport/protocol';
import { countConsolidated, runCubeExport } from '../commands/cubeExport/cubeExportRun';
import { logRestBestEffort } from '../tm1Rest/bestEffort';
import { WebviewPanelHost } from './webviewPanelHost';
import { renderWebviewShell } from './webviewShell';
import { postTo } from './typedPost';
import { errMsg } from '../utils/errMsg';

function buildL10n(): L10nMap {
  return {
    dimension: vscode.l10n.t('Dimension'),
    selection: vscode.l10n.t('Selection'),
    leaves: vscode.l10n.t('(all leaf elements)'),
    elements: vscode.l10n.t('{0} elements'),
    expression: vscode.l10n.t('MDX expression'),
    someConsolidated: vscode.l10n.t('{0} of {1} elements are consolidated and are not exported while consolidated values are skipped.'),
    allConsolidated: vscode.l10n.t('All elements are consolidated: nothing is exported while consolidated values are skipped.'),
    choose: vscode.l10n.t('Select…'),
    reset: vscode.l10n.t('Reset'),
    output: vscode.l10n.t('Output'),
    elementName: vscode.l10n.t('Element name'),
    separator: vscode.l10n.t('Separator'),
    tab: vscode.l10n.t('Tab'),
    semicolon: vscode.l10n.t('Semicolon'),
    comma: vscode.l10n.t('Comma'),
    header: vscode.l10n.t('Header row with dimension names'),
    skipZero: vscode.l10n.t('Skip zero and empty values'),
    skipConsolidated: vscode.l10n.t('Skip consolidated values'),
    skipRule: vscode.l10n.t('Skip rule-calculated values'),
    export: vscode.l10n.t('Export…'),
    sandbox: vscode.l10n.t('Sandbox'),
    baseData: vscode.l10n.t('(base data)'),
    loading: vscode.l10n.t('Loading…'),
  };
}

const CSS = [
  '[hidden] { display: none !important; }',
  'body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); margin: 0; }',
  '.wrap { padding: 12px 16px 40px; display: flex; flex-direction: column; gap: 14px; max-width: 900px; }',
  'table { border-collapse: collapse; width: 100%; }',
  'th { text-align: left; font-weight: 600; padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border); }',
  'td { padding: 6px 8px; vertical-align: top; border-bottom: 1px solid var(--vscode-panel-border); }',
  'td.dim { white-space: nowrap; }',
  '.cell { display: flex; flex-direction: column; gap: 6px; }',
  'select, input[type=text] { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 2px; padding: 2px 6px; font-family: inherit; font-size: 13px; height: 26px; box-sizing: border-box; }',
  '.pick { display: flex; gap: 8px; align-items: center; }',
  '.hint { margin-top: 4px; font-size: 12px; color: var(--vscode-editorWarning-foreground); }',
  '.hint.bad { color: var(--vscode-errorForeground); }',
  '.summary { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 420px; }',
  'button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: none; border-radius: 2px; padding: 2px 10px; font-size: 12px; cursor: pointer; }',
  'button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }',
  '.opts { display: flex; flex-direction: column; gap: 6px; }',
  '.row { display: flex; gap: 8px; align-items: center; }',
  'button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; border-radius: 2px; padding: 4px 14px; font-size: 13px; cursor: pointer; align-self: flex-start; }',
  'button.primary:hover { background: var(--vscode-button-hoverBackground); }',
  'button.primary:disabled { opacity: .45; cursor: default; }',
  '.err { color: var(--vscode-errorForeground); }',
].join('\n');

function body(t: L10nMap): string {
  return `<div class="wrap">
  <div id="loading">${esc(t.loading)}</div>
  <table id="dims" hidden><thead><tr><th>${esc(t.dimension)}</th><th>${esc(t.selection)}</th><th>${esc(t.output)}</th></tr></thead><tbody></tbody></table>
  <div class="opts">
    <label class="row">${esc(t.separator)}
      <select id="sep"><option value="tab">${esc(t.tab)}</option><option value=";">${esc(t.semicolon)}</option><option value=",">${esc(t.comma)}</option></select>
    </label>
    <label class="row" id="sandboxRow" hidden>${esc(t.sandbox)}
      <select id="sandbox"><option value="">${esc(t.baseData)}</option></select>
    </label>
    <label class="row"><input type="checkbox" id="header" checked>${esc(t.header)}</label>
    <label class="row"><input type="checkbox" id="skipZero" checked>${esc(t.skipZero)}</label>
    <label class="row"><input type="checkbox" id="skipConsolidated" checked>${esc(t.skipConsolidated)}</label>
    <label class="row"><input type="checkbox" id="skipRule">${esc(t.skipRule)}</label>
  </div>
  <div id="error" class="err" hidden></div>
  <button id="export" class="primary" disabled>${esc(t.export)}</button>
</div>`;
}

/** The Architect "Export as text data" dialog: elements per dimension, filters, then a text file. */
export class CubeExportPanel {
  private static host: WebviewPanelHost<ToHost>;

  static initialize(extensionUri: vscode.Uri): void {
    this.host = new WebviewPanelHost<ToHost>('tm1.cubeExport', 'Export Cube Data');
    this.host.initialize(extensionUri);
  }

  static disposePanelsForServer(serverUrl: string): void {
    this.host?.disposePanelsForServer(serverUrl);
  }

  static open(cfg: Tm1Config, cube: string): void {
    this.host.open({
      key: `${cfg.serverUrl}::@${identityTag(cfg)}:export#${cube}`,
      title: vscode.l10n.t('Export Cube Data: {0}', cube),
      html: (webview: vscode.Webview, extensionUri: vscode.Uri) => {
        const l10n = buildL10n();
        return renderWebviewShell({
          cspSource: webview.cspSource,
          css: CSS,
          body: body(l10n),
          globals: { __l10n: l10n },
          scriptUris: [String(webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'out', 'webview', 'cubeExport.js')))],
        });
      },
      onMessage: (msg: ToHost, panel: vscode.WebviewPanel) => CubeExportPanel.onMessage(msg, panel, cfg, cube),
    });
  }

  private static async onMessage(msg: ToHost, panel: vscode.WebviewPanel, cfg: Tm1Config, cube: string): Promise<void> {
    const post = (m: ToClient): void => { void postTo<ToClient>(panel.webview, m); };
    try {
      if (msg.type === 'ready') {
        // One request for dimensions, default hierarchies and their public subsets
        // (2-3 ms on 11.8 and v12, 2026-12-07); the default hierarchy need not be
        // the same-named one.
        type Dim = { Name: string; DefaultHierarchy?: { Name?: string; ElementAttributes?: Array<{ Name: string; Type: string }> } };
        const res = await apiRequest('GET', `Cubes('${encodeODataKey(cube)}')/Dimensions?$select=Name&$expand=DefaultHierarchy($select=Name;$expand=ElementAttributes($select=Name,Type))`, undefined, undefined, cfg);
        assertOk(res, 'Cube dimensions');
        const dims = parseBody<{ value: Dim[] }>(res).value.map(d => ({
          dim: d.Name,
          hier: d.DefaultHierarchy?.Name || d.Name,
          aliases: (d.DefaultHierarchy?.ElementAttributes ?? []).filter(a => String(a.Type) === 'Alias').map(a => a.Name),
        }));
        // Default = the server's active sandbox, as in the cube viewer.
        const sandboxes = await isSandboxEnabled(cfg) ? (await listSandboxes(cfg)).map(s => s.Name) : [];
        post({ type: 'init', dims, sandboxes, activeSandbox: getActiveSandboxName(cfg) ?? '' });
      } else if (msg.type === 'pick') {
        // The element picker of the rest of the extension (cube viewer axes):
        // tree, subsets, filters, alias. Opens in this panel's window.
        const { i, current: c } = msg;
        await openDimensionBrowser(c.dim, cfg, {
          mode: 'selection',
          multiSelect: true,
          acceptsExpression: true,
          ...(c.hier !== c.dim ? { initialHier: c.hier } : {}),
          ...(c.mode === 'list' ? { initialSelection: c.elements } : {}),
          ...(c.mode === 'expression' ? { initialSourceMdx: c.expression } : {}),
          ...(c.alias ? { initialAlias: c.alias } : {}),
          ...(panel.viewColumn !== undefined ? { viewColumn: panel.viewColumn } : {}),
          onSelect: (sel, displayAlias) => {
            const pick = pickFromSelection(c.dim, c.hier, sel, displayAlias ?? '');
            post({ type: 'picked', i, pick });
            // Counted afterwards so the row updates at once; a failed count just shows no hint.
            void countConsolidated(cfg, pick).then(
              (n) => post({ type: 'consolidated', i, pick, ...n }),
              (e: unknown) => logRestBestEffort('cubeExport', 'count consolidated', e),
            );
          },
        });
      } else if (msg.type === 'export') {
        try {
          const folder = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(homedir());
          const uri = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.joinPath(folder, `${cube}.txt`),
            filters: { [vscode.l10n.t('Text file')]: ['txt'] },
          });
          if (!uri) { return; }
          const sep = msg.sep === 'tab' ? '\t' : msg.sep;
          const n = await runCubeExport(cfg, { cube, picks: msg.picks, filters: msg.filters, sep, header: msg.header, sandbox: msg.sandbox }, uri.fsPath);
          if (n !== undefined) {
            void vscode.window.showInformationMessage(vscode.l10n.t('{0} lines written to {1}', String(n), uri.fsPath));
          }
        } finally {
          post({ type: 'done' });
        }
      }
    } catch (e) {
      post({ type: 'error', message: errMsg(e) });
    }
  }
}
