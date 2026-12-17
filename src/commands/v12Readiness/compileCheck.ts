import * as vscode from 'vscode';
import type { Tm1Config } from '../../tm1Rest/transport/types';
import { apiRequest } from '../../tm1Rest/client';
import { parseBodySafe } from '../../tm1Rest/parseRest';
import { isOk } from '../../tm1Rest/httpError';
import { batchRequests, batchError, BATCH_CHUNK } from '../../tm1Rest/batch';
import { PROC_SECTIONS, type CompileFailure, type CompileResult, type ProcSection, type SourceProcess } from '../../v12Readiness/types';

/** Name of the throw-away process the compiler sees. `CompileProcess` saves nothing (measured: 404 afterwards). */
const PROBE_NAME = '}VSCode_Readiness_Compile';

const MAX_CONSECUTIVE_HTTP_ERRORS = 10;

const SECTION_BY_PROCEDURE: Record<string, ProcSection> = { Prolog: 'prolog', Metadata: 'metadata', Data: 'data', Epilog: 'epilog' };

/**
 * Dry-compiles every v11 process on a connected TM1 12 database (`POST /CompileProcess`).
 * Catches what a list of names cannot: syntax the v12 parser reads differently, variables it
 * resolves differently. Measured 2026-10-07: 366 processes of the 11.8 test server compiled on
 * 12.5.9 in 0.7 s; 49 rejected, 47 of them already found by the rules.
 *
 * The data source is sent as `None`: a v11 file or ODBC source does not exist on the target and
 * is a finding of its own. Variables and parameters go along so their names resolve — each
 * variable WITH its `Position`: without it 12.5.9 refuses every call with `400 code 114
 * ObjectPropertyValueInvalid` (measured 2026-10-07; the first click test died on it).
 */
export async function compileOnV12(
  processes: SourceProcess[],
  target: Tm1Config,
  server: string,
  token: vscode.CancellationToken,
  progress: vscode.Progress<{ message?: string; increment?: number }>,
): Promise<CompileResult> {
  const failures: CompileFailure[] = [];
  const notCheckable: string[] = [];
  let checked = 0;
  let consecutiveHttpErrors = 0;
  let version: string | undefined;
  try {
    const v = await apiRequest('GET', 'Configuration?$select=ProductVersion', undefined, undefined, target);
    if (isOk(v)) { version = parseBodySafe<{ ProductVersion?: string }>(v, {}).ProductVersion; }
  } catch { /* cosmetic */ }

  // One `$batch` round trip per chunk (measured 2026-12-13: CompileProcess works as a batch
  // item on 11.8 and 12, with the same answers as lone calls; 200 processes at 50 ms RTT:
  // 8.6 s one by one, 0.52 s batched).
  for (let i = 0; i < processes.length && !token.isCancellationRequested; i += BATCH_CHUNK) {
    const slice = processes.slice(i, i + BATCH_CHUNK);
    progress.report({ message: `${i} / ${processes.length}`, increment: (slice.length / Math.max(processes.length, 1)) * 100 });
    const answers = await batchRequests(target, slice.map(p => ({ method: 'POST' as const, url: 'CompileProcess', body: { Process: {
      Name: PROBE_NAME,
      PrologProcedure: p.code.prolog, MetadataProcedure: p.code.metadata,
      DataProcedure: p.code.data, EpilogProcedure: p.code.epilog,
      DataSource: { Type: 'None' },
      // A neutral value per type: the compiler derives the type from it, the real default stays here.
      Parameters: (p.parameters ?? []).map(x => ({ ...x, Value: x.Type === 'Numeric' ? 0 : '' })),
      Variables: p.variables ?? [],
    } } })));
    slice.forEach((p, k) => {
      const res = answers[k];
      // A refused request is not a compile error: the process counts as "not checkable". One
      // such process is no reason to stop; ten in a row mean the request itself is wrong (or
      // the server is) — then stop instead of firing the rest at it.
      if (!isOk(res)) {
        notCheckable.push(p.name);
        if (++consecutiveHttpErrors >= MAX_CONSECUTIVE_HTTP_ERRORS) {
          // Status 0 = the batch round trip itself failed; its reason says more than "HTTP 0".
          const why = res.statusCode === 0 ? batchError(res, 'CompileProcess')?.message : `CompileProcess HTTP ${res.statusCode}`;
          throw new Error(`${why} for ${MAX_CONSECUTIVE_HTTP_ERRORS} processes in a row (last: "${p.name}")`);
        }
        return;
      }
      consecutiveHttpErrors = 0;
      checked++;
      type SyntaxError = { Procedure?: string; LineNumber?: number; Message?: string };
      for (const err of parseBodySafe<{ value?: SyntaxError[] }>(res, {}).value ?? []) {
        failures.push({
          process: p.name,
          section: SECTION_BY_PROCEDURE[err.Procedure ?? ''] ?? PROC_SECTIONS[0],
          // The compiler counts from 1, the report from 0.
          line: Math.max(0, (err.LineNumber ?? 1) - 1),
          message: err.Message ?? '',
        });
      }
    });
  }
  return { server, ...(version ? { version } : {}), checked, failures, notCheckable, partial: checked + notCheckable.length < processes.length };
}
