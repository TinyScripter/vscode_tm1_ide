import * as vscode from 'vscode';
import { apiRequest } from '../../tm1Rest/client';
import { encodeODataKey as k } from '../../utils/odataKey';
import type { Tm1Config } from '../../tm1Rest/transport/types';

/** What a tree node points at, as the OData path of its key lookup. */
export type GoneTarget =
  | { kind: 'cube'; cube: string }
  | { kind: 'dimension'; dim: string; hier?: string }
  | { kind: 'subset'; dim: string; hier?: string; subset: string; isPrivate: boolean };

function keyPath(t: GoneTarget): string {
  if (t.kind === 'cube') return `Cubes('${k(t.cube)}')`;
  const hier = `Dimensions('${k(t.dim)}')/Hierarchies('${k(t.hier || t.dim)}')`;
  if (t.kind === 'dimension') return hier;
  return `${hier}/${t.isPrivate ? 'PrivateSubsets' : 'Subsets'}('${k(t.subset)}')`;
}

/**
 * True when the object a (stale) tree node points at no longer exists: says
 * so, and lets the caller refresh the tree instead of opening an empty panel
 * (E2E w-conc-F4). One key lookup (~1 ms); any other failure returns false
 * and leaves the reporting to the panel's own load.
 */
export async function isGoneFromServer(cfg: Tm1Config, target: GoneTarget, onGone: () => void): Promise<boolean> {
  try {
    const res = await apiRequest('GET', `${keyPath(target)}?$select=Name`, undefined, undefined, cfg);
    if (res.statusCode !== 404) return false;
  } catch {
    return false;
  }
  const name = target.kind === 'cube' ? target.cube : target.kind === 'subset' ? target.subset : target.dim;
  void vscode.window.showErrorMessage(vscode.l10n.t('"{0}" no longer exists on the server.', name));
  onGone();
  return true;
}
