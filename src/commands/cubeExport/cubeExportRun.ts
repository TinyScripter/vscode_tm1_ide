import * as vscode from 'vscode';
import { promises as fs } from 'fs';
import { randomBytes } from 'crypto';
import { assertOk } from '../../tm1Rest/client';
import type { Tm1Config } from '../../tm1Rest/transport/types';
import { sandboxHeader } from '../../tm1Rest/sandboxTracker';
import { errMsg } from '../../utils/errMsg';
import { isOk } from '../../tm1Rest/httpError';
import { cellsetPathOf, countCellsetCells, deleteCellset, executeMdxCancellable, mdxSetSize, readCellsetPage } from '../../tm1Rest/cubeExportApi';
import { buildExportMdx, formatLine, keepCell, memberLabel, memberSelect, pickSet, type DimPick, type ExportFilters } from '../../cubeExport/cubeExportPure';
import { fmtNumber } from '../../utils/displayFormat';

/** Cells per page; 10 000 measured at about 150 ms and 3 MB of JSON on 11.8. */
const PAGE = 10_000;
/**
 * Pages in flight. TM1 reads one cellset in parallel: 215 / 111 / 86 / 60 ms
 * per page at 1 / 2 / 3 / 4 (11.8, 2026-12-07). Four is also the default
 * `tm1.maxSockets` cap, so more would only queue.
 */
const PARALLEL = 4;

export interface ExportJob {
  cube: string;
  picks: DimPick[];
  filters: ExportFilters;
  sep: string;
  header: boolean;
  /** Sandbox to read; '' = base data. */
  sandbox: string;
}

/** How many members of a pick are consolidated, i.e. dropped by "skip consolidated". */
export async function countConsolidated(cfg: Tm1Config, p: DimPick): Promise<{ consolidated: number; total: number }> {
  if (p.mode === 'leaves') { return { consolidated: 0, total: 0 }; }
  const [total, leaves] = await Promise.all([
    mdxSetSize(cfg, pickSet(p, { skipZero: false, skipConsolidated: false, skipRuleDerived: false }), p.dim),
    mdxSetSize(cfg, pickSet(p, { skipZero: false, skipConsolidated: true, skipRuleDerived: false }), p.dim),
  ]);
  return { consolidated: total - leaves, total };
}

/** Above this many cells a full crossjoin (no NON EMPTY) asks first. */
const CONFIRM_CELLS = 1_000_000;

/**
 * Without NON EMPTY the server builds the whole crossjoin, which takes long
 * before the first cell arrives. So multiply the set sizes first and let the user decide.
 * Returns false when the user declines.
 */
async function confirmFullCrossjoin(cfg: Tm1Config, job: ExportJob): Promise<boolean> {
  const sizes = await Promise.all(job.picks.map(p => mdxSetSize(cfg, pickSet(p, job.filters), p.dim)));
  const cells = sizes.reduce((a, b) => a * b, 1);
  if (cells <= CONFIRM_CELLS) { return true; }
  const go = vscode.l10n.t('Export');
  const pick = await vscode.window.showWarningMessage(
    vscode.l10n.t('Zero values are included, so the export covers {0} cells. Continue?', fmtNumber(cells)),
    { modal: true }, go,
  );
  return pick === go;
}

/**
 * Runs the export into `file`. Returns the number of lines written, or
 * `undefined` when the user cancelled. A cancelled or failed run leaves no
 * file behind (half an export looks like a whole one) and keeps the old one.
 */
export async function runCubeExport(cfg: Tm1Config, job: ExportJob, file: string): Promise<number | undefined> {
  if (!job.filters.skipZero && !await confirmFullCrossjoin(cfg, job)) { return undefined; }
  return vscode.window.withProgress({
    location: vscode.ProgressLocation.Notification,
    title: vscode.l10n.t('Exporting {0}', job.cube),
    cancellable: true,
  }, async (progress, token) => {
    // Written next to the target and renamed at the end: a failed or cancelled
    // run must not destroy the file the user chose to overwrite. Unique name,
    // created exclusively: a neighbour file or a second export to the same
    // target must never be truncated or shared.
    const part = `${file}.${randomBytes(6).toString('hex')}.part`;
    const out = await fs.open(part, 'wx');
    let ok = false;
    let cellset: string | undefined;
    // The cellset lives in the sandbox it was created in; every call on it carries the same header.
    const sb = sandboxHeader(job.sandbox);
    try {
      const post = await executeMdxCancellable(cfg, buildExportMdx(job.cube, job.picks, job.filters), sb, token);
      if (isOk(post)) { cellset = cellsetPathOf(post); }
      // A cancelled run answers 500 with code 174 (11.8 "TM1UserException: Cancel", v12 a localized text).
      if (token.isCancellationRequested) { return undefined; }
      assertOk(post, 'ExecuteMDX');
      const path = cellset!;
      const total = await countCellsetCells(cfg, path, sb);
      if (token.isCancellationRequested) { return undefined; }
      if (job.header) {
        await out.write(formatLine(job.picks.map(p => p.dim), 'Value', job.sep) + '\r\n');
      }
      // Alias values come with the members (11.8 and v12, 2026-12-11); a member of a
      // dimension without that attribute just answers an empty Attributes object.
      const members = memberSelect(job.picks);
      const readPage = async (skip: number): Promise<string[]> => {
        const page = await readCellsetPage(cfg, path, skip, PAGE, members, sb);
        const tuples = page.Axes[0]?.Tuples ?? [];
        const lines: string[] = [];
        page.Cells.forEach((c, i) => {
          const t = tuples[i];
          if (t && keepCell(c, job.filters)) { lines.push(formatLine(t.Members.map((m, k) => memberLabel(m, job.picks[k]?.alias)), c.Value, job.sep)); }
        });
        return lines;
      };
      // Sliding window: PARALLEL reads in flight, written strictly in page order.
      const pending: Array<Promise<string[]>> = [];
      let nextSkip = 0;
      const launch = (): void => {
        if (nextSkip >= total) { return; }
        const p = readPage(nextSkip);
        // Marked handled at once: a later page may fail while an earlier one is awaited,
        // or after a cancel; the awaiting loop still sees the rejection.
        void p.catch(() => undefined);
        pending.push(p);
        nextSkip += PAGE;
      };
      for (let i = 0; i < PARALLEL; i++) { launch(); }
      let written = 0;
      let read = 0;
      while (pending.length) {
        if (token.isCancellationRequested) { return undefined; }
        const lines = await pending.shift()!;
        if (token.isCancellationRequested) { return undefined; }
        launch();
        if (lines.length) { await out.write(lines.join('\r\n') + '\r\n'); }
        written += lines.length;
        const step = Math.min(PAGE, total - read);
        read += step;
        progress.report({
          increment: (step / total) * 100,
          message: vscode.l10n.t('{0} of {1} cells read, {2} lines written', String(read), String(total), String(written)),
        });
      }
      await out.close();
      if (token.isCancellationRequested) { return undefined; }
      try {
        await fs.rename(part, file);
      } catch (err) {
        // Typically the target is open in Excel (Windows: EPERM). The export is
        // complete: keep it under its temporary name instead of deleting it.
        ok = true;
        throw new Error(vscode.l10n.t('Could not replace {0} ({1}). The export is kept as {2}.', file, errMsg(err), part));
      }
      ok = true;
      return written;
    } finally {
      if (!ok) {
        await out.close().catch(() => undefined);
        await fs.rm(part, { force: true });
      }
      if (cellset) { void deleteCellset(cfg, cellset, sb); }
    }
  });
}
