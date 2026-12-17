export {};

// Editor core only: the full 'monaco-editor' entry also evaluates ~80 Monarch
// grammars plus the TS/JSON/CSS/HTML services on every webview open. Every
// editor here uses its own language (ti, tm1rules, mdx).
// @ts-expect-error -- no .d.ts next to the ESM file; the type comes from the main entry below
import * as monacoCore from 'monaco-editor/esm/vs/editor/edcore.main.js';
import type * as monacoTypes from 'monaco-editor';
const monaco = monacoCore as typeof monacoTypes;

(globalThis as unknown as { monaco: typeof monaco }).monaco = monaco;
