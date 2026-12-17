// Someone else saved the process while it was open here. The save guard (ETag,
// 412) catches it; the editor then opens its conflict dialog: the server's
// version next to the user's, differences taken over one by one. The dialog
// itself lives in the webview (webviewClient/processEditorMonaco/conflictDialog.ts).
import * as vscode from 'vscode';
import { fetchProcessEtag, getProcess, PROCESS_FULL_SELECT } from '../../tm1Rest/processApi';
import { postTo } from '../../webviews/typedPost';
import type { ConflictSide, HostToWebview, ProtocolDataSource, ProtocolProcessParameter, ProtocolProcessVariable } from '../../webviewClient/processEditorMonaco/protocol';
import { extractProcessData, getPanelTitle } from './processEditorUtils';
import { isLive, serverLabel, type PanelSession, type ServerVersion } from './state';

/** The process as the server holds it now, with its ETag. */
async function fetchServerVersion(session: PanelSession): Promise<ServerVersion> {
  const json = await getProcess(session.config, session.processName, { select: PROCESS_FULL_SELECT });
  const p = extractProcessData(session.processName, json);
  return {
    etag: String(json['@odata.etag'] ?? ''),
    code: {
      prolog: p.prolog, metadata: p.metadata, data: p.data, epilog: p.epilog,
      parameters: p.parameters ?? [], variables: p.variables ?? [], hasSecurity: p.hasSecurity,
    },
    dataSource: p.dataSource,
  };
}

function sideOf(v: ServerVersion): ConflictSide {
  // The stored ODBC password stays on the host: the webview never holds it.
  const { password: _pw, ...dataSource } = (v.dataSource ?? { Type: 'None' }) as Record<string, unknown>;
  return {
    sections: { prolog: v.code.prolog, metadata: v.code.metadata, data: v.code.data, epilog: v.code.epilog },
    parameters: v.code.parameters as ProtocolProcessParameter[],
    variables: v.code.variables as ProtocolProcessVariable[],
    dataSource: dataSource as unknown as ProtocolDataSource,
    hasSecurity: v.code.hasSecurity,
  };
}

/**
 * Fetches the server's version and opens the conflict dialog in the editor.
 * Remembered as `pendingServer`: a save that carries its ETag back
 * (`resolvedEtag`) has seen it and may build on it.
 */
export async function openConflictDialog(session: PanelSession): Promise<void> {
  const base = session.server;
  const theirs = await fetchServerVersion(session);
  if (!isLive(session)) { return; }
  session.pendingServer = theirs;
  session.announcedEtag = theirs.etag;
  postTo<HostToWebview>(session.panel.webview, {
    type: 'conflictOpen',
    processName: session.processName,
    etag: theirs.etag,
    base: sideOf(base ?? theirs),
    server: sideOf(theirs),
  });
}

/**
 * The save carries the ETag of the server version the user resolved against:
 * from now on the editor builds on that one. Its ETag guards the save, and a
 * failed compile restores it, not the user's older base.
 */
export function adoptResolved(session: PanelSession, resolvedEtag: string | undefined): void {
  const theirs = session.pendingServer;
  if (!theirs || !resolvedEtag || theirs.etag !== resolvedEtag) { return; }
  session.pendingServer = undefined;
  adopt(session, theirs, session.dirty);
}

function adopt(session: PanelSession, theirs: ServerVersion, dirty: boolean): void {
  session.server = theirs;
  // In place: a save in progress holds this object and commits into it.
  session.code = Object.assign(session.code ?? {}, theirs.code);
  session.dataSource = theirs.dataSource;
  session.dirty = dirty;
  if (isLive(session)) { session.panel.title = getPanelTitle(session.processName, dirty, serverLabel(session.serverKey, session.config)); }
}

/**
 * Tab came back to the front: one cheap ETag read (`$select=Name`). A foreign
 * save is announced once per server version; a clean editor can take it over
 * at once, otherwise the dialog compares.
 */
export async function checkServerChanged(session: PanelSession): Promise<void> {
  const base = session.server;
  // Our own save in flight moves the ETag before `server` follows it: never a colleague's save.
  if (!base || !isLive(session) || session.saving) { return; }
  const etag = await fetchProcessEtag(session.config, session.processName).catch(() => undefined);
  if (!etag || etag === base.etag || etag === session.announcedEtag || session.server !== base || session.saving) { return; }
  session.announcedEtag = etag;
  const show = vscode.l10n.t('Show Changes');
  const reload = vscode.l10n.t('Reload');
  const msg = vscode.l10n.t('"{0}" was saved on the server by someone else since you opened it.', session.processName);
  const pick = session.dirty
    ? await vscode.window.showWarningMessage(msg, show)
    : await vscode.window.showWarningMessage(msg, reload, show);
  if (!pick || !isLive(session)) { return; }
  if (pick === show) { await openConflictDialog(session); return; }
  // Still clean? Then the editor equals the version it opened: the server's replaces it.
  const theirs = await fetchServerVersion(session);
  if (session.dirty || session.server !== base || !isLive(session)) { return; }
  const side = sideOf(theirs);
  const post = (m: HostToWebview) => postTo<HostToWebview>(session.panel.webview, m);
  post({ type: 'monacoApplyExternal', sections: side.sections, seq: Date.now() });
  post({ type: 'monacoSetParameters', parameters: side.parameters });
  post({ type: 'monacoSetVariables', variables: side.variables });
  post({ type: 'monacoSetDataSource', dataSource: side.dataSource });
  post({ type: 'monacoSetSecurity', hasSecurity: side.hasSecurity });
  adopt(session, theirs, false);
}
