/**
 * The one `acquireVsCodeApi()` call per webview.
 *
 * VS Code throws on a second `acquireVsCodeApi()` in the same webview, so the
 * handle is memoised: every module of a bundle that asks gets the same
 * instance. Typed by the bundle's webview-to-host union, so an unknown
 * outbound message `type` fails to compile.
 *
 * Import the handle, never `declare const vscode` — see
 * `src/test/noWebviewVscodeGlobal.test.ts`.
 */
import { setDisplayLanguage } from '../../utils/displayFormat';

export interface VsCodeApi<TOut, TState = unknown> {
  postMessage(msg: TOut): void;
  getState(): TState | undefined;
  setState(state: TState): void;
}

declare function acquireVsCodeApi(): VsCodeApi<unknown>;

/**
 * Kept on the global object, not in this module: a lazily loaded second bundle
 * (the MDX popup editor) carries its own copy of this module and must get the
 * handle the first bundle acquired.
 */
const shared = globalThis as { __tm1VsCodeApi?: VsCodeApi<unknown> };
let languageSet = false;

/**
 * Dates and numbers in this bundle follow the shell's `<html lang>`. Once per
 * bundle copy: the lazily loaded MDX popup brings its own displayFormat.
 * Guarded: unit tests load webview modules without a DOM, the bundle guards
 * with a minimal one.
 */
function initDisplayLanguage(): void {
  if (languageSet) { return; }
  languageSet = true;
  setDisplayLanguage(typeof document === 'undefined' ? undefined : document.documentElement?.lang || undefined);
}

/**
 * The webview API, typed by the outbound union `TOut` (mandatory: defaults to
 * `never`) and the shape the bundle keeps in `setState`.
 */
export function getVsCodeApi<TOut = never, TState = unknown>(): VsCodeApi<TOut, TState> {
  shared.__tm1VsCodeApi ??= acquireVsCodeApi();
  initDisplayLanguage();
  return shared.__tm1VsCodeApi as VsCodeApi<TOut, TState>;
}

/** Same, but `null` where no webview bridge exists (module loaded outside a webview, e.g. in a unit test). */
export function tryGetVsCodeApi<TOut = never, TState = unknown>(): VsCodeApi<TOut, TState> | null {
  return typeof acquireVsCodeApi === 'function' ? getVsCodeApi<TOut, TState>() : null;
}
