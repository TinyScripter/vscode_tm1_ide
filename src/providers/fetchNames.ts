/**
 * Shared fetchNames cache — no vscode dependency.
 * Imported by tiDiagnosticsProvider and processEditor to avoid pulling in
 * the vscode-dependent completion provider classes in test environments.
 */
import { apiRequest, assertOk, getConfig } from '../tm1Client';
import { cacheScope } from '../tm1Rest/transport/session';
import { runWithoutAbortSignal } from '../tm1Rest/transport/abortScope';
import type { Tm1Config } from '../tm1Rest/transport/types';
import { listDimensionsWithHierarchies } from '../tm1Rest/dimensionApi';
import { parseBody } from '../tm1Rest/parseRest';
import { errMsg } from '../utils/errMsg';
import { INTERACTIVE_CAP_MS } from '../tm1Rest/timeouts';
import { registerServerDisposer } from '../serverState/serverDisposeRegistry';

const cache = new Map<string, { names: string[]; ts: number }>();
const inFlight = new Map<string, Promise<string[]>>();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function _cacheKey(endpoint: string, config?: Tm1Config): string {
  const cfg = config ?? getConfig();
  // Who asks decides what is listed (impersonation, another user or v12
  // database on the same URL), so the scope sits in front; `invalidateCache`
  // checks the URL at the front and the endpoint at the back.
  return `${cfg.serverUrl ? cacheScope(cfg) : '__default__'}::${endpoint}`;
}

/**
 * `fresh`: skip the cached list. Only for a user action that shows the list
 * (opening a dialog, Refresh): an object made elsewhere since connect must be
 * in it (E2E sec-F3). Lint and completion stay on the cache.
 */
export interface FetchNamesOptions { fresh?: boolean }

/** Name list for completion and lint callers; every failure yields `[]`. */
export async function fetchNames(endpoint: string, config?: Tm1Config, opts?: FetchNamesOptions): Promise<string[]> {
  try {
    return await fetchNamesOrThrow(endpoint, config, opts);
  } catch (err) {
    console.warn(`[fetchNames] failed for '${endpoint}': ${errMsg(err)}`);
    return [];
  }
}

/**
 * Same list and cache, but a failure throws. For commands where `[]` would be
 * read as "the server has none" (Go to Object, Bedrock detection).
 */
export async function fetchNamesOrThrow(endpoint: string, config?: Tm1Config, opts?: FetchNamesOptions): Promise<string[]> {
  const key = _cacheKey(endpoint, config);
  if (opts?.fresh) { cache.delete(key); inFlight.delete(key); }
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL) { return cached.names; }
  // On connect, `warmCache`, diagnostics and completion ask for the same lists
  // at once; share the running request instead of sending each one again.
  const running = inFlight.get(key);
  if (running) { return running; }

  // Shared by every caller meanwhile, so it runs outside the first caller's abort scope.
  const task = runWithoutAbortSignal(() => _load(endpoint, config)).then((names) => {
    // An invalidation while the request ran removed the entry: do not cache.
    if (inFlight.get(key) === task) { cache.set(key, { names, ts: Date.now() }); }
    return names;
  }).finally(() => { if (inFlight.get(key) === task) { inFlight.delete(key); } });
  inFlight.set(key, task);
  return task;
}

async function _load(endpoint: string, config?: Tm1Config): Promise<string[]> {
  const cfg = config ?? getConfig();
  let names: string[];
  if (endpoint === 'Hierarchies') {
    const dims = await listDimensionsWithHierarchies(cfg, 5000);
    // Distinct: names like `Leaves` repeat once per dimension.
    names = [...new Set(dims.flatMap(d =>
      (d.Hierarchies ?? []).map((h: any) => h.Name as string).filter(Boolean),
    ))];
  } else {
    const res = await apiRequest('GET', `${endpoint}?$select=Name`, undefined, INTERACTIVE_CAP_MS, cfg);
    assertOk(res);
    const parsed = parseBody<{ value?: Array<{ Name?: string }> }>(res);
    names = (parsed.value ?? []).map(e => e.Name as string);
  }
  return names;
}

export function invalidateCache(endpoint?: string, serverUrl?: string): void {
  if (!endpoint && !serverUrl) {
    cache.clear();
    inFlight.clear();
    return;
  }
  const matches = (key: string): boolean =>
    (!serverUrl || key.startsWith(`${serverUrl}|`)) && (!endpoint || key.endsWith(`::${endpoint}`));
  for (const key of cache.keys()) { if (matches(key)) { cache.delete(key); } }
  for (const key of inFlight.keys()) { if (matches(key)) { inFlight.delete(key); } }
  if (endpoint) {
    for (const cb of namesChanged) {
      try { cb(endpoint, serverUrl); } catch (e) { console.warn(`[fetchNames] names-changed listener: ${errMsg(e)}`); }
    }
  }
}

const namesChanged: Array<(endpoint: string, serverUrl: string | undefined) => void> = [];

/**
 * Called when one object list of a server changed (an object was created or
 * deleted) - not on disconnect, which drops every list of a server at once.
 */
export function onNamesChanged(cb: (endpoint: string, serverUrl: string | undefined) => void): () => void {
  namesChanged.push(cb);
  return () => { const i = namesChanged.indexOf(cb); if (i >= 0) { namesChanged.splice(i, 1); } };
}

// Server-keyed cache. The registry runs on disconnect AND on impersonation
// start/end — object names depend on read rights, so a list fetched as one
// user must not be served to the other.
registerServerDisposer('fetchNames', (url) => invalidateCache(undefined, url));

export function warmCache(config?: Tm1Config): void {
  // Best-effort prefetch — a miss (e.g. a 401 before a server profile is
  // selected) is harmless: the on-demand fetchNames call retries and surfaces
  // real errors. Deliberately swallowed to avoid noise on the warm path.
  for (const ep of ['Cubes', 'Dimensions', 'Hierarchies', 'Processes', 'Chores']) {
    fetchNames(ep, config).catch(() => {});
  }
}
