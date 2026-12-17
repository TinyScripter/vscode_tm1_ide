import * as vscode from 'vscode';

/**
 * Numeric settings with the default and bounds of their package.json schema.
 * The schema only guards the Settings UI; a hand-edited settings.json can hold
 * text, NaN or an out-of-range number. Text in an interval reached setInterval
 * as NaN and polled without pause (E2E w-cfg-F1); "abc" in maxDiffRows printed
 * "NaN total diffs" (w-cfg-F4). A test keeps this table equal to the schema.
 */
export const NUMBER_SETTINGS = {
  'tm1.timeoutMs': { def: 0, min: 0 },
  'tm1.connectTimeoutMs': { def: 20000, min: 1000 },
  'tm1.debugPollTimeoutMs': { def: 30000, min: 1000 },
  'tm1.maxSockets': { def: 4, min: 1, max: 16 },
  'tm1.threadRefreshMs': { def: 2000, min: 250 },
  'tm1.threadRefreshTimeoutMs': { def: 5000, min: 1000 },
  'tm1.messageLogRefreshMs': { def: 5000, min: 250 },
  'tm1.objectExplorerAutoRefreshMs': { def: 0, min: 0 },
  'tm1.tests.floatTolerance': { def: 1e-9 },
  'tm1.tests.maxDiffRows': { def: 2000, min: 0, max: 200000 },
} as const satisfies Record<string, { def: number; min?: number; max?: number }>;

export type NumberSettingKey = keyof typeof NUMBER_SETTINGS;

/** The setting as a finite number: the default for anything else, then clamped to the schema bounds. */
export function readNumberSetting(key: NumberSettingKey): number {
  const spec: { def: number; min?: number; max?: number } = NUMBER_SETTINGS[key];
  const dot = key.lastIndexOf('.');
  const raw = vscode.workspace.getConfiguration(key.slice(0, dot)).get<unknown>(key.slice(dot + 1));
  const v = typeof raw === 'number' && Number.isFinite(raw) ? raw : spec.def;
  return Math.min(Math.max(v, spec.min ?? -Infinity), spec.max ?? Infinity);
}
