// Pure (vscode-free) name check for new dimensions and cubes.
//
// Measured on v11 (Velowerk, scripts/live/objectNameLimitsProbe.js, 2026-12-12):
// TM1 rejects \ / * ? " < > | ' , ; and tab (Code 54 / 248), ':' in cube names,
// and anything over 203 characters (characters, not bytes). On v12 a dimension
// name with ':' took the whole database down (503, reproduced twice), so ':' is
// blocked for dimensions too. Everything else TM1 accepts (umlauts, CJK, digits
// first, [ ] { } . - %), so it passes here.
// '}' first makes a control object, '!' and '@' clash with rule syntax (IBM
// developer guide): allowed, but flagged as a warning.

export const MAX_OBJECT_NAME = 203;

const FORBIDDEN = /[\\/:*?"<>|',;\t]/;

/**
 * The first character TM1 refuses in an object name, or undefined. Process,
 * chore, subset, view and hierarchy names refuse the same set as cube names,
 * ':' included (Velowerk, scripts/live/objectNameCharsByTypeProbe.js, 2026-12-12).
 */
export function forbiddenNameChar(name: string): string | undefined {
  return FORBIDDEN.exec(name)?.[0];
}

export type ObjectNameIssue =
  | { level: 'error'; code: 'empty' | 'tooLong' | 'exists' }
  | { level: 'error'; code: 'badChar'; char: string }
  | { level: 'warning'; code: 'controlPrefix' }
  | { level: 'warning'; code: 'ruleChar'; char: string };

export function checkObjectName(raw: string, existingNames: string[]): ObjectNameIssue | undefined {
  const name = (raw ?? '').trim();
  if (!name) return { level: 'error', code: 'empty' };
  if (name.length > MAX_OBJECT_NAME) return { level: 'error', code: 'tooLong' };
  const bad = forbiddenNameChar(name);
  if (bad !== undefined) return { level: 'error', code: 'badChar', char: bad };
  const lower = name.toLowerCase();
  if (existingNames.some(n => n.toLowerCase() === lower)) return { level: 'error', code: 'exists' };
  if (name.startsWith('}')) return { level: 'warning', code: 'controlPrefix' };
  const rule = /[!@]/.exec(name);
  if (rule) return { level: 'warning', code: 'ruleChar', char: rule[0] };
  return undefined;
}
