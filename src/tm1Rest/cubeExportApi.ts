// REST side of the cube data export (commands/cubeExport/cubeExportRun.ts):
// set sizes, the cancellable ExecuteMDX, cell count, paged cellset reads.
import { apiRequest, assertOk } from './client';
import { parseBody } from './parseRest';
import { encodeODataKey } from '../utils/odataKey';
import type { Tm1Config } from './transport/types';
import { logRestBestEffort } from './bestEffort';
import { postExecution, type ExecutionTag } from './executionTag';
import { newRunContext, runContextHeaders } from './transport/auth';
import { cancelJob, cancelThread, findJobIdByRequestId, findThreadIdByContext } from './threadApi';
import type { ExportCell, ExportMember } from '../cubeExport/cubeExportPure';

/** The part of a cancellation token this layer needs (vscode.CancellationToken fits). */
export interface CancelSignal {
  readonly isCancellationRequested: boolean;
  onCancellationRequested(listener: () => unknown): { dispose(): unknown };
}

/** Number of members of an MDX set, counted on the server. */
export async function mdxSetSize(cfg: Tm1Config, mdx: string, what: string): Promise<number> {
  const res = await apiRequest('POST', 'ExecuteMDXSetExpression?$select=Ordinal,Cardinality', JSON.stringify({ MDX: mdx }), undefined, cfg);
  assertOk(res, what);
  const set = parseBody<{ Ordinal?: number; Cardinality: number }>(res);
  // Each call leaves a MemberSets(n) on the server (Location header, 11.8 and v12).
  if (typeof set.Ordinal === 'number') {
    void apiRequest('DELETE', `MemberSets(${set.Ordinal})`, undefined, 10_000, cfg).catch(() => undefined);
  }
  return set.Cardinality;
}

/**
 * POST the export MDX so that a cancel stops it ON THE SERVER: closing the
 * request alone leaves TM1 building the cellset. 11.8 finds the thread by its
 * own context and kills it (`500 TM1UserException: Cancel` 6 ms later); v12
 * starts it `respond-async` and cancels the Job its request id names (the
 * poll then answers `asyncresult: 500`, code 174). Measured 2026-12-11.
 */
export async function executeMdxCancellable(
  cfg: Tm1Config, mdx: string, sb: Record<string, string> | undefined, token: CancelSignal,
): Promise<{ statusCode: number; body: string }> {
  const context = cfg.version === 'v12' ? undefined : newRunContext();
  let requestId: string | undefined;
  let gaveUp = false;
  const cancel = async (): Promise<void> => {
    try {
      if (context !== undefined) {
        const id = await findThreadIdByContext(cfg, context);
        if (id !== undefined) { await cancelThread(cfg, id); }
      } else if (requestId !== undefined) {
        const id = await findJobIdByRequestId(cfg, requestId);
        if (id !== undefined) { await cancelJob(cfg, id); }
      } else {
        return; // v12 before TM1 named the job: onJob cancels it.
      }
    } catch (e) {
      logRestBestEffort('cubeExport', 'cancel MDX', e);
    }
    // Stop polling either way; the caller only reports "cancelled".
    gaveUp = true;
  };
  const tag: ExecutionTag = context !== undefined ? { headers: runContextHeaders(context) } : {
    async: {
      onJob: (id) => { requestId = id; if (token.isCancellationRequested) { void cancel(); } },
      isLive: () => !gaveUp,
    },
  };
  const sub = token.onCancellationRequested(() => { void cancel(); });
  try {
    return await postExecution('ExecuteMDX', JSON.stringify({ MDX: mdx }), 0, cfg, sb, tag);
  } catch (err) {
    if (token.isCancellationRequested) { return { statusCode: 499, body: '' }; }
    throw err;
  } finally {
    sub.dispose();
  }
}

export interface CellsetPage {
  Axes: Array<{ Tuples: Array<{ Members: ExportMember[] }> }>;
  Cells: ExportCell[];
}

/** `Cellsets('<id>')` of a successful ExecuteMDX answer. */
export function cellsetPathOf(post: { statusCode: number; body: string }): string {
  return `Cellsets('${encodeODataKey(parseBody<{ ID: string }>(post).ID)}')`;
}

/** Cells of a cellset, counted on the server. An empty or non-numeric 200 body must not pass as zero cells and replace the file. */
export async function countCellsetCells(cfg: Tm1Config, cellset: string, sb: Record<string, string> | undefined): Promise<number> {
  const res = await apiRequest('GET', `${cellset}/Cells/$count?$format=text/plain`, undefined, undefined, cfg, sb);
  assertOk(res, 'Cell count');
  const text = res.body.trim();
  const total = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(total)) {
    throw new Error(`Cell count: unexpected answer "${text.slice(0, 80)}"`);
  }
  return total;
}

/** One page of a single-axis cellset: the tuples and cells from `skip`, `top` of each. */
export async function readCellsetPage(
  cfg: Tm1Config, cellset: string, skip: number, top: number, memberSelect: string, sb: Record<string, string> | undefined,
): Promise<CellsetPage> {
  const res = await apiRequest('GET', `${cellset}?$expand=Axes($select=Ordinal;$expand=Tuples($skip=${skip};$top=${top};$select=Ordinal;$expand=Members($select=${memberSelect}))),Cells($skip=${skip};$top=${top};$select=Value,RuleDerived)`, undefined, undefined, cfg, sb);
  assertOk(res, 'Cellset page');
  return parseBody<CellsetPage>(res);
}

/** Best effort: the session end frees it anyway. */
export async function deleteCellset(cfg: Tm1Config, cellset: string, sb: Record<string, string> | undefined): Promise<void> {
  await apiRequest('DELETE', cellset, undefined, 10_000, cfg, sb).catch((e: unknown) => logRestBestEffort('cubeExport', 'delete cellset', e));
}
