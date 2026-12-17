/**
 * Shared choreography for a server-side datasource preview.
 *
 * Both preview paths run a transient inline process through
 * `POST ExecuteProcessWithReturn` and pick the captured rows out of a log file.
 * Extracted from `asciiPreview.ts` when the ODBC preview arrived, because the
 * details here were all paid for once already and must not be re-derived:
 *
 * - a FAILED run still answers HTTP 201; the outcome lives in
 *   `ProcessExecuteStatusCode`, and swallowing it is what once made "preview does
 *   not work" impossible to diagnose,
 * - the reason for a failure is only in the error log TM1 wrote alongside,
 * - the capture log holds verbatim datasource rows, so a failed cleanup has to be
 *   visible rather than silent.
 */

import { randomUUID } from 'crypto';
import { apiRequest, apiRequestBinary } from '../../tm1Rest/client';
import type { Tm1Config } from '../../tm1Rest/transport/types';
import { errMsg } from '../../utils/errMsg';
import { encodeODataKey } from '../../utils/odataKey';
import { decodeServerText } from '../../utils/serverText';
import { classifyExecuteStatus, fetchErrorLog, findLatestErrorLogFile } from '../../tm1Rest/executionApi';
import { isOk } from '../../tm1Rest/httpError';

/** `noTextReason` of a run that wrote no log at all — for the ODBC path: no row was rejected. */
export const NO_LOG_NAMED = 'the server named no log file';

export interface InlinePreviewResult {
  /** Captured log text, or undefined when the log could not be read. */
  text?: string;
  /** `ProcessExecuteStatusCode` as reported, for callers that care. */
  status: string;
  /** Why `text` is missing: no log was named, or reading it failed. */
  noTextReason?: string;
}

export interface InlinePreviewOptions {
  /**
   * OData path of the capture log, for paths that name it themselves. Omit to
   * take the log TM1 names on its own out of the response — that needs
   * `expandErrorLog`.
   */
  logPath?: string;
  /**
   * Ask for `$expand=ErrorLogFile`, whose `Filename` then locates the log. The
   * ODBC path needs this: it captures rows through `ItemReject`, so the file is
   * TM1's own error log and only the server knows its name.
   */
  expandErrorLog?: boolean;
  /**
   * Prefix of the process name. Each run gets a name of its own (prefix plus a
   * random suffix), handed to `buildBody` and used to find the run's log: with
   * one shared name a run read (and the ODBC path deleted) the log of another,
   * concurrent run (review F77).
   */
  runNamePrefix: string;
  /** Prefix for cleanup warnings, e.g. `asciiPreview`. */
  label: string;
  /** What the log holds, for the cleanup warning. */
  describeContents: string;
  /**
   * Throw the cause of a failed execution call instead of answering undefined.
   * For callers without a second read strategy: there the swallowed cause left
   * only a generic "could not read" that named nothing.
   */
  throwOnExecFailure?: boolean;
}

/**
 * Turn an aborted preview run into the server's own sentence.
 *
 * TM1 answers a failed inline execution with HTTP 201 and merely
 * `ProcessExecuteStatusCode: "Aborted"` — the reason ("Unable to open data
 * source '…'") lives only in the error log it wrote alongside. Without this the
 * caller can only report a generic failure that names no cause.
 */
export async function describeFailedPreview(
  config: Tm1Config,
  status: string,
  processName: string,
  knownLogFile?: string,
): Promise<string> {
  const file = knownLogFile ?? await findLatestErrorLogFile(config, processName);
  const detail = file ? (await fetchErrorLog(config, file))?.trim() : undefined;
  return detail ? `${status} — ${detail}` : status;
}

/**
 * Run the inline process, read the capture log, delete it.
 *
 * Returns undefined when the execution call itself failed (non-2xx or network),
 * so the caller can fall through to another read strategy. Throws only when the
 * process ran and aborted — that is a real, reportable failure with a cause.
 */
export async function runInlinePreview(
  config: Tm1Config,
  buildBody: (processName: string) => string,
  opts: InlinePreviewOptions,
): Promise<InlinePreviewResult | undefined> {
  const runName = `${opts.runNamePrefix}_${randomUUID().replace(/-/g, '')}`;
  const body = buildBody(runName);
  const action = opts.expandErrorLog
    ? 'ExecuteProcessWithReturn?$expand=ErrorLogFile'
    : 'ExecuteProcessWithReturn';

  let exec;
  try {
    exec = await apiRequest('POST', action, body, undefined, config);
  } catch (err) {
    if (opts.throwOnExecFailure) { throw err; }
    return undefined;
  }
  if (!isOk(exec)) {
    if (opts.throwOnExecFailure) {
      throw new Error(`HTTP ${exec.statusCode} — ${String(exec.body ?? '').slice(0, 500)}`);
    }
    return undefined;
  }

  const parsed = JSON.parse(exec.body || '{}') as {
    ProcessExecuteStatusCode?: string;
    ErrorLogFile?: { Filename?: string };
  };
  const status = String(parsed.ProcessExecuteStatusCode ?? '');
  let serverLogName = parsed.ErrorLogFile?.Filename;
  // Some 11.x servers answer `CompletedSuccessfully` and name no `ErrorLogFile`
  // although the run rejected records and wrote the log (reported 2026-12-14,
  // Oracle source: the ten rows sat in the file, the preview said "no rows").
  // The newest log of this process name is then the run's own: the name is
  // unique to this run, so no older log can carry it.
  if (!serverLogName && opts.expandErrorLog && !opts.logPath) {
    serverLogName = await findLatestErrorLogFile(config, runName);
  }

  if (classifyExecuteStatus(status) === 'major') {
    throw new Error(await describeFailedPreview(config, status, runName, serverLogName));
  }

  const logPath = opts.logPath
    ?? (serverLogName ? `ErrorLogFiles('${encodeODataKey(serverLogName)}')` : undefined);
  if (!logPath) { return { status, noTextReason: NO_LOG_NAMED }; }

  let text: string | undefined;
  let noTextReason: string | undefined;
  try {
    const log = await apiRequestBinary('GET', `${logPath}/Content`, undefined, config);
    if (isOk(log)) {
      text = decodeServerText(log.body);
      if (!text) { noTextReason = `${logPath} is empty`; }
    } else {
      noTextReason = `GET ${logPath}/Content answered HTTP ${log.statusCode}`;
    }
  } catch (err) {
    noTextReason = `GET ${logPath}/Content failed: ${errMsg(err)}`;
  }

  // Best-effort cleanup (fire-and-forget) — but NOT silent: the log holds
  // verbatim datasource rows, so a server that refuses the DELETE leaves that
  // data behind and the user must be able to see why.
  apiRequest('DELETE', logPath, undefined, undefined, config)
    .then((del) => {
      if (!isOk(del)) {
        console.warn(`[${opts.label}] temp log not deleted (HTTP ${del.statusCode}) — it still holds ${opts.describeContents} on the TM1 server`);
      }
    })
    .catch((err) => {
      console.warn(`[${opts.label}] temp log not deleted: ${errMsg(err)} — it still holds ${opts.describeContents} on the TM1 server`);
    });

  return { text, status, ...(noTextReason ? { noTextReason } : {}) };
}
