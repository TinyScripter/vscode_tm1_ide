// Messages between the cube export webview and its host.
import type { DimPick, ExportFilters } from './cubeExportPure';

export type ToHost =
  | { type: 'ready' }
  /** Open the dimension browser for row `i`, preset with its current pick. */
  | { type: 'pick'; i: number; current: DimPick }
  | { type: 'export'; picks: DimPick[]; filters: ExportFilters; sep: string; header: boolean; sandbox: string };

export type ToClient =
  | { type: 'init'; dims: Array<{ dim: string; hier: string; aliases: string[] }>; sandboxes: string[]; activeSandbox: string }
  /** What the user applied in the dimension browser; `alias` = the alias active there. */
  | { type: 'picked'; i: number; pick: DimPick }
  /** Consolidated members of that pick (counted on the server), for the skip-consolidated hint. */
  | { type: 'consolidated'; i: number; pick: DimPick; consolidated: number; total: number }
  | { type: 'done' }
  | { type: 'error'; message: string };
