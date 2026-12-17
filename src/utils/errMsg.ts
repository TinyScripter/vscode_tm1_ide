import { ERR_CONTEXT, TRANSPORT_STEP } from './errContext';

/** The thrown value's own text, unchanged — for logic that matches on it. */
export function rawErrMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

type Translate = (message: string, ...args: Array<string | number>) => string;

// vscode-free module: the localizer is plugged in once at activation
// (`setErrTranslator(vscode.l10n.t)`); without it the English text stands.
let translate: Translate = (message, ...args) =>
  message.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)] ?? ''));

export function setErrTranslator(fn: Translate): void { translate = fn; }

/** The English keys {@link errMsg} may emit; a test holds them in the l10n bundle. */
export const ERR_MSG_KEYS = [
  'TM1 does not accept this name (forbidden character or too long).',
  'No permission for this action on the TM1 server.',
  '"{0}" no longer exists on the server.',
  // Written by the vscode-free $batch helpers (`tm1Rest/batch.ts`, `cellBatch.ts`).
  'Outcome unknown, not retried: {0}',
  'Outcome unknown: no answer for this item in the $batch response',
  '$batch answered HTTP {0}',
  '$batch answer without per-item results',
] as const;

/** Localizes one of {@link ERR_MSG_KEYS} for vscode-free code. */
export function errText(key: (typeof ERR_MSG_KEYS)[number], ...args: Array<string | number>): string {
  return translate(key, ...args);
}

/** Context prefixes `tm1Rest/` throws, localized here (it may not import vscode). */
export const ERR_CONTEXT_KEYS: readonly string[] = Object.values(ERR_CONTEXT);
const DROPPED_CONTEXT = new Set<string>(Object.values(TRANSPORT_STEP));
const KNOWN_CONTEXT = new Set<string>(ERR_CONTEXT_KEYS);

function localizePrefix(prefix: string): string {
  return prefix.split(': ').map((seg) => {
    if (DROPPED_CONTEXT.has(seg)) { return null; }
    return KNOWN_CONTEXT.has(seg) ? translate(seg) : seg;
  }).filter((seg): seg is string => seg !== null).join(': ');
}

/** Thrown by `apiRequest` for the no-server placeholder instead of a request. */
export const NO_SERVER_MESSAGE = 'No TM1 server connected.';

const HTTP_TAIL = /HTTP (\d{3}): ([\s\S]*)$/;
const RIGHTS_REFUSAL = /ObjectSecurityNo\w*Rights|Insufficient security privileges|do not have the required permissions/;

/** True when TM1 refused for a missing right (403, or 400 with Code 63/67 — see errMsg). */
export function isPermissionError(err: unknown): boolean {
  const m = HTTP_TAIL.exec(rawErrMsg(err));
  return !!m && (m[1] === '403' || RIGHTS_REFUSAL.test(m[2]));
}
const LONG_QUOTED = /'([^']{60})[^']+'/g;

/**
 * Human-readable message for display. TM1's own wording for a refused name, a
 * missing right and a missing object is replaced by a plain sentence (the
 * context prefix in front of `HTTP nnn:` stays); every other error passes
 * through, with over-long quoted names cut to 60 characters.
 */
export function errMsg(err: unknown): string {
  const raw = rawErrMsg(err);
  if (raw === NO_SERVER_MESSAGE) { return translate(raw); }
  const m = HTTP_TAIL.exec(raw);
  if (!m) { return raw.replace(LONG_QUOTED, "'$1…'"); }
  const prefix = localizePrefix(raw.slice(0, m.index));
  const status = Number(m[1]);
  const detail = m[2];
  if (/ObjectNameInvalid|TM1ObjectEx::Register/.test(detail)) {
    return prefix + translate(ERR_MSG_KEYS[0]);
  }
  // TM1 refuses a missing right mostly as 400, not 403 (measured 2026-12-13, v11.8:
  // Code 63 ObjectSecurityNoAdminRights / "required permissions", Code 67
  // ObjectSecurityNoWriteRights / "Insufficient security privileges").
  if (status === 403 || RIGHTS_REFUSAL.test(detail)) {
    return prefix + translate(ERR_MSG_KEYS[1]);
  }
  // Only TM1's own "not in collection" 404 means a missing object; a bare 404
  // is a wrong route (base path, proxy, API the version lacks) and keeps its text.
  const gone = status === 404 ? /'([^']+)' can not be found in collection/.exec(detail) : null;
  if (gone) {
    return prefix + translate(ERR_MSG_KEYS[2], gone[1].length > 60 ? gone[1].slice(0, 60) + '…' : gone[1]);
  }
  return (prefix + raw.slice(m.index)).replace(LONG_QUOTED, "'$1…'");
}
