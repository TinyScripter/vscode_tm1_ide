// src/security/api/dimSecurityApi.ts
import type { Tm1Config } from '../../tm1Rest/transport/types';
import type { DimPermLevel } from '../types/permission';
import type { PermChange, SaveResult } from './cubeSecurityApi';
import { elementRef } from './_odata';
import { writeCellsWithFallback } from '../../tm1Rest/cellBatch';
import { executeMdxCellset } from './mdxCellset';
import { createCube } from '../../tm1Rest/cubeApi';

/** Control cube holding dimension permissions; `}Dimensions` × `}Groups`. */
const SECURITY_CUBE = '}DimensionSecurity';

export async function fetchAllDimPerms(cfg: Tm1Config): Promise<Record<string, Record<string, DimPermLevel>>> {
  const mdx = `SELECT {TM1FILTERBYLEVEL(TM1SUBSETALL([}Groups]),0)} ON COLUMNS, {TM1FILTERBYLEVEL(TM1SUBSETALL([}Dimensions]),0)} ON ROWS FROM [}DimensionSecurity]`;
  const body = await executeMdxCellset(cfg, mdx, 'fetchAllDimPerms', undefined, SECURITY_CUBE);

  const colAxis = body.Axes.find(a => a.Ordinal === 0);
  const rowAxis = body.Axes.find(a => a.Ordinal === 1);
  const groupNames = (colAxis?.Tuples ?? []).map(t => t.Members[0]?.Name ?? '');
  const dimNames = (rowAxis?.Tuples ?? []).map(t => t.Members[0]?.Name ?? '');
  const numCols = groupNames.length || 1;

  const out: Record<string, Record<string, DimPermLevel>> = {};
  for (const d of dimNames) if (d) out[d] = {};
  for (const cell of body.Cells) {
    const row = Math.floor(cell.Ordinal / numCols);
    const col = cell.Ordinal % numCols;
    const dim = dimNames[row];
    const group = groupNames[col];
    if (!dim || !group) continue;
    const value = cell.Value;
    out[dim][group] = (typeof value === 'string' && value.length > 0 ? value : 'NONE') as DimPermLevel;
  }
  return out;
}

/** POST /Cubes `}DimensionSecurity`. TM1 does not create it on tm1.Update (404,
 *  live 11.8, 2026-12-12). `%7D` stays pre-encoded, as in `createElementSecurityCube`. */
export async function createDimSecurityCube(cfg: Tm1Config): Promise<void> {
  await createCube(cfg, { Name: SECURITY_CUBE, 'Dimensions@odata.bind': ["Dimensions('%7DDimensions')", "Dimensions('%7DGroups')"] });
}

export async function updateDimPerms(
  cfg: Tm1Config,
  dimName: string,
  changes: PermChange[],
): Promise<SaveResult> {
  if (changes.length === 0) return { ok: [], errors: [] };
  const path = "Cubes('%7DDimensionSecurity')/tm1.Update";
  const cell = (ch: PermChange) => ({
    Cells: [{ 'Tuple@odata.bind': [elementRef('}Dimensions', dimName), elementRef('}Groups', ch.group)] }],
    Value: ch.level,
  });
  const r = await writeCellsWithFallback(cfg, path, changes, cell, ch => `updateDimPerms[${ch.group}]`);
  return {
    ok: r.ok.map(ch => ({ group: ch.group })),
    errors: r.errors.map(e => ({ group: e.change.group, reason: e.reason })),
  };
}
