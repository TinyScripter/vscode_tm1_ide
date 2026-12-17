import * as vscode from 'vscode';
import type { Tm1Config } from '../tm1Rest/transport/types';
import { errMsg, rawErrMsg } from '../utils/errMsg';
import { apiRequest } from '../tm1Rest/client';
import { parseBodySafe } from '../tm1Rest/parseRest';
import { logBestEffort } from '../providers/bestEffortLog';

/**
 * The connected user's built-in role, as TM1 reports it in `ActiveUser.Type`
 * (measured 2026-12-13 on v11.8 and v12: exactly one of these five; with
 * impersonation it is the impersonated user's). Rights per connection
 * (E2E w-nonadmin): unknown = no entry = every menu shows, as before.
 */
const ROLES = ['Admin', 'SecurityAdmin', 'DataAdmin', 'OperationsAdmin', 'User'] as const;
export type UserRole = typeof ROLES[number];
const isRole = (t: string | undefined): t is UserRole => (ROLES as readonly (string | undefined)[]).includes(t);

const _roles = new Map<string, UserRole>();

export function getUserRole(serverId: string): UserRole | undefined {
  return _roles.get(serverId);
}

export function forgetUserRole(serverId: string): void {
  _roles.delete(serverId);
}

/** Reads the role once; true when it changed (the caller refreshes the tree). */
export async function readUserRole(serverId: string, cfg: Tm1Config): Promise<boolean> {
  const before = _roles.get(serverId);
  try {
    const res = await apiRequest('GET', 'ActiveUser?$select=Type', undefined, 15000, cfg);
    const type = res.statusCode === 200 ? parseBodySafe<{ Type?: string }>(res, {}).Type : undefined;
    if (isRole(type)) { _roles.set(serverId, type); } else { _roles.delete(serverId); }
  } catch (err) {
    _roles.delete(serverId);
    logBestEffort('userRole', `read role on ${serverId}`, err);
  }
  return _roles.get(serverId) !== before;
}

/**
 * Who sees the security tools (user decision, w-nonadmin F3): Admin and
 * SecurityAdmin. Measured 2026-12-13 (Velowerk): SecurityAdmin reads every
 * security cube and creates users, but writing an }ElementSecurity cell is
 * Code 67 for it — TM1 says so on save.
 */
export function mayUseSecurity(role: UserRole | undefined): boolean {
  return role === undefined || role === 'Admin' || role === 'SecurityAdmin';
}

/**
 * Who sees and changes every model object: Admin and DataAdmin (user decision
 * w-nonadmin O1; measured 2026-12-13: DataAdmin creates and saves processes and
 * rules, the others are refused).
 */
export function isModelAdmin(role: UserRole | undefined): boolean {
  return role === undefined || role === 'Admin' || role === 'DataAdmin';
}

/**
 * `errMsg`, except that TM1's 404 for an object the user may simply not see
 * (no read rights answer exactly like a missing object, measured 2026-12-13)
 * does not claim the object is gone (w-nonadmin F3).
 */
export function errMsgForServer(err: unknown, serverId: string | undefined): string {
  const hidden = /HTTP 404: [\s\S]*'([^']+)' can not be found in collection/.exec(rawErrMsg(err))?.[1];
  if (hidden && serverId && !isModelAdmin(getUserRole(serverId))) {
    return vscode.l10n.t('No access to "{0}" — it does not exist or your user cannot see it.', hidden);
  }
  return errMsg(err);
}
