// src/commands/security/dimSecurityMatrix.ts
// Manager + opener for DimSecurityMatrix webview (all dims × selected groups).

import * as vscode from 'vscode';
import { getServerConfig, getServerNameByConfig } from '../../serverState/state';
import { getHtml } from './dimSecurityMatrixWebview';
import { listGroups } from '../../security/api/groupsApi';
import { fetchAllDimPerms, updateDimPerms, createDimSecurityCube } from '../../security/api/dimSecurityApi';
import { CubeViewerManager } from '../cubeViewer/manager';
import { detectMode } from '../../security/core/v12Adapter';
import type { DimPermLevel, PermLevel } from '../../security/types/permission';
import type { HostToWebview, WebviewToHost } from '../../webviewClient/securityDimMatrix/protocol';
import { errMsg } from '../../utils/errMsg';
import { WebviewPanelHost } from '../../webviews/webviewPanelHost';
import { emptyOnMissingSecurityCube } from './securityCubeNotice';
import { SecurityCubeMissingError } from '../../security/api/mdxCellset';
import { listDimensionNames } from '../../tm1Rest/dimensionApi';
import { postTo } from '../../webviews/typedPost';

const host = new WebviewPanelHost<WebviewToHost>('tm1.dimSecurityMatrix', 'DimSecurityMatrix');

export function initializeDimSecurityMatrix(extensionUri: vscode.Uri): void {
  host.initialize(extensionUri);
}

export function disposeAllDimSecurityMatrix(): void {
  host.disposeAll();
}

export function disposeDimSecurityMatrixForServer(serverId: string): void {
  host.disposePanelsForServer(serverId);
}

function post(panel: vscode.WebviewPanel, msg: HostToWebview): void {
  postTo<HostToWebview>(panel.webview, msg);
}

function dimListFromPerms(perms: Record<string, Record<string, DimPermLevel>>): string[] {
  return Object.keys(perms).sort((a, b) => a.localeCompare(b));
}

export async function openDimSecurityMatrix(serverId: string): Promise<void> {
  if (host.reveal(serverId)) return;

  const cfg = getServerConfig(serverId);
  if (!cfg) {
    vscode.window.showErrorMessage(vscode.l10n.t('Server config not found for serverId {0}', serverId));
    return;
  }

  // Set while `}DimensionSecurity` does not exist. The first save then creates it,
  // after a warning: an EMPTY cube hides every dimension from every non-admin
  // group (live 11.8, scripts/live/dimSecurityCubeCreateProbe.js, 2026-12-12),
  // and tm1.Update on the missing cube is a 404 — TM1 does not create it.
  let cubeMissing = false;
  const readPerms = () => fetchAllDimPerms(cfg).then((p) => { cubeMissing = false; return p; }, (e: unknown) => {
    if (e instanceof SecurityCubeMissingError) cubeMissing = true;
    return emptyOnMissingSecurityCube<Record<string, Record<string, DimPermLevel>>>()(e);
  });

  host.open({
    key: serverId,
    title: vscode.l10n.t('Dimension Security: {0}', getServerNameByConfig(cfg) ?? cfg.serverUrl),
    html: getHtml,
    onMessage: async (msg, panel) => {
      if (msg.type === 'ready') {
        const [groups, perms, mode] = await Promise.all([listGroups(cfg), readPerms(), detectMode(cfg)]);
        post(panel, {
          type: 'init',
          // Without the cube there are no rows to read: list the dimensions instead —
          // fresh, not the completion cache, which misses a dimension made since connect.
          dims: cubeMissing ? await listDimensionNames(cfg).catch(() => []) : dimListFromPerms(perms),
          groups,
          perms,
          v12Mode: mode === 'v12',
        });
      } else if (msg.type === 'save') {
        const failAll = (reason: string) =>
          post(panel, { type: 'saved', ok: [], errors: msg.changes.map(ch => ({ dim: ch.dim, group: ch.group, reason })) });
        if (cubeMissing) {
          const create = vscode.l10n.t('Create and save');
          const pick = await vscode.window.showWarningMessage(
            vscode.l10n.t("'{0}' does not exist yet. Once it exists, every group that is not ADMIN loses every dimension until it is given READ or more there. Create it and save?", '}DimensionSecurity'),
            { modal: true },
            create,
          );
          if (pick !== create) { failAll(vscode.l10n.t('Cancelled')); return; }
          try {
            await createDimSecurityCube(cfg);
            cubeMissing = false;
          } catch (e) {
            failAll(errMsg(e));
            return;
          }
        }
        const byDim = new Map<string, Array<{ group: string; level: PermLevel }>>();
        for (const ch of msg.changes) {
          let bucket = byDim.get(ch.dim);
          if (!bucket) {
            bucket = [];
            byDim.set(ch.dim, bucket);
          }
          bucket.push({ group: ch.group, level: ch.level });
        }
        const allOk: Array<{ dim: string; group: string }> = [];
        const allErrors: Array<{ dim: string; group: string; reason: string }> = [];
        const tasks = Array.from(byDim.entries()).map(async ([dimName, changes]) => {
          try {
            const result = await updateDimPerms(cfg, dimName, changes);
            for (const o of result.ok) allOk.push({ dim: dimName, group: o.group });
            for (const e of result.errors) allErrors.push({ dim: dimName, group: e.group, reason: e.reason });
          } catch (e) {
            const reason = errMsg(e);
            for (const ch of changes) allErrors.push({ dim: dimName, group: ch.group, reason });
          }
        });
        await Promise.allSettled(tasks);
        post(panel, { type: 'saved', ok: allOk, errors: allErrors });
      } else if (msg.type === 'refresh') {
        post(panel, { type: 'refreshed', perms: await readPerms() });
      } else if (msg.type === 'openView') {
        await CubeViewerManager.open('}DimensionSecurity', cfg);
      }
    },
  });
}
