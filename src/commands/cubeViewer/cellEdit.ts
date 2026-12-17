import { updateCells } from '../../tm1Client';
import { describeNetworkError } from '../../utils/networkErrorText';
import type { Tm1Config } from '../../tm1Rest/transport/types';
import { classifyWriteError, type WriteError } from '../../cubeViewer/cellWrite';
import { describePicklistRejection } from './picklistWriteError';
import { isOk } from '../../tm1Rest/httpError';
import { readCellValues } from '../../tm1Rest/cellValues';
import { splitHierKey } from '../../utils/hierKeyPure';
import { escapeMdx } from '../../utils/odataKey';

export interface CellEditArgs {
  cubeName: string;
  dimensions: string[];
  coordinates: string[];
  value: number | string;
  ri: number;
  ci: number;
  config: Tm1Config;
  /** Raw picklist definition for this cell (`pickDefinitionForCell` in the
   *  webview, the same check as the arrow) — `null`/`undefined` when the cell
   *  does not carry one. Feeds into `classifyWriteError` to interpret TM1's
   *  uninformative 285 error as a picklist violation, and into
   *  `describePicklistRejection` to include the allowed values in the
   *  message. Both the single-edit path and the bulk path (`cellEditBulk`,
   *  Ctrl+V and Delete via `bulkWrite.ts`) pass this through PER TARGET — a
   *  delete has no value that could be checked against the list up front, so
   *  the message must still take effect there. */
  picklistDef?: string | null;
}

export type CellEditResult =
  | { ok: true;  ri: number; ci: number }
  | { ok: false; ri: number; ci: number; error: WriteError };

/** Server-side endpoint for the cellEdit message handler. Exported for unit tests;
 *  the panel's message routing calls this function and passes the result back. */
export async function handleCellEditMessage(a: CellEditArgs): Promise<CellEditResult> {
  try {
    const res = await updateCells(
      a.cubeName,
      [{ Dimensions: a.dimensions, Coordinates: a.coordinates, Value: a.value }],
      a.config,
    );
    if (isOk(res)) {
      return { ok: true, ri: a.ri, ci: a.ci };
    }
    let error = classifyWriteError(res.statusCode, res.body, !!a.picklistDef);
    if (error.kind === 'picklist') {
      error = await describePicklistRejection(a.config, a.picklistDef ?? null);
    }
    return { ok: false, ri: a.ri, ci: a.ci, error };
  } catch (err) {
    return { ok: false, ri: a.ri, ci: a.ci, error: networkError(err, a.config) };
  }
}

const networkError = (err: unknown, cfg: Tm1Config): WriteError =>
  ({ kind: 'network', message: describeNetworkError(err, cfg.serverUrl) });

/** Cells per `tm1.Update` POST in the bulk path. */
const BULK_CHUNK = 1000;

export interface CellEditBulkArgs {
  cubeName: string;
  dimensions: string[];
  targets: Array<{ coordinates: string[]; value: number | string; ri: number; ci: number; picklistDef?: string | null }>;
  config: Tm1Config;
}

export interface CellEditBulkResult {
  okCount: number;
  firstError: { ri: number; ci: number; error: WriteError } | null;
}

/**
 * Paste/Delete: one array POST per chunk instead of one POST per cell, same
 * result as before (in order, stop on the first error). TM1 writes an array
 * all-or-nothing (`updateCells`), so a rejected slice is halved until the first
 * bad cell is alone — about 2·log2(n) POSTs instead of one per cell — and that
 * cell goes through `handleCellEditMessage` for its error text and picklist.
 */
export async function handleCellEditBulk(a: CellEditBulkArgs): Promise<CellEditBulkResult> {
  let okCount = 0;
  const write = async (slice: CellEditBulkArgs['targets']): Promise<CellEditBulkResult['firstError']> => {
    if (slice.length === 1) {
      const t = slice[0];
      const r = await handleCellEditMessage({
        cubeName: a.cubeName, dimensions: a.dimensions, coordinates: t.coordinates, value: t.value,
        ri: t.ri, ci: t.ci, config: a.config, picklistDef: t.picklistDef ?? null,
      });
      if (r.ok) { okCount++; return null; }
      return { ri: r.ri, ci: r.ci, error: r.error };
    }
    try {
      const res = await updateCells(
        a.cubeName,
        slice.map((t) => ({ Dimensions: a.dimensions, Coordinates: t.coordinates, Value: t.value })),
        a.config,
      );
      if (isOk(res)) { okCount += slice.length; return null; }
    } catch (err) {
      // No retry after a timeout or network error: TM1 may still be writing
      // the batch, and a second write would race it.
      return { ri: slice[0].ri, ci: slice[0].ci, error: networkError(err, a.config) };
    }
    const mid = Math.ceil(slice.length / 2);
    return (await write(slice.slice(0, mid))) ?? write(slice.slice(mid));
  };
  for (let i = 0; i < a.targets.length; i += BULK_CHUNK) {
    const firstError = await write(a.targets.slice(i, i + BULK_CHUNK));
    if (firstError) { return { okCount, firstError }; }
  }
  return { okCount, firstError: null };
}

/**
 * The value a cell holds on the server now, or undefined when it cannot be
 * read. One MDX call; used before Ctrl+Z writes back (E2E w-conc-F3).
 */
export async function readCellNow(cube: string, dimensions: string[], coordinates: string[], config: Tm1Config): Promise<unknown> {
  if (dimensions.length === 0 || dimensions.length !== coordinates.length) return undefined;
  const tuple = dimensions.map((key, i) => {
    const { dim, hier } = splitHierKey(key);
    return `[${escapeMdx(dim)}].[${escapeMdx(hier)}].[${escapeMdx(coordinates[i])}]`;
  }).join(',');
  const res = await readCellValues(config, `SELECT {(${tuple})} ON 0 FROM [${escapeMdx(cube)}]`).catch(() => undefined);
  return res?.ok ? res.cells[0]?.Value : undefined;
}

/** True when the server still holds what this session wrote; numbers compare as numbers. */
export function cellStillHolds(current: unknown, expected: number | string): boolean {
  if (typeof expected === 'number') return Number(current ?? 0) === expected;
  // A cleared numeric cell reads back as null (measured 2026-12-13, v11.8), and 0 is empty to TM1 too.
  if (expected === '' && (current === 0 || current === null || current === undefined)) return true;
  return String(current ?? '') === expected;
}
