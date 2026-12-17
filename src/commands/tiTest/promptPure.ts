/**
 * Pure (vscode-free) validation for the test-name prompt in `prompt.ts`. All
 * the rules live here, the prompt layer just feeds user input in. That way the rules are testable without a
 * `vscode` mock.
 */

/** Why a test name is refused; `prompt.ts` turns it into a localized sentence. */
export type TestNameProblem = 'empty' | 'slash' | 'dots' | 'chars' | 'trailing' | 'reserved' | 'exists';

/**
 * The name becomes a folder, so it must be a valid Windows folder name too
 * (E2E w-input-O5): no : * ? " < > | or control characters, no trailing dot or
 * space, and no reserved device name (CON, NUL, COM1 …), also with an extension.
 */
export function validateTestName(input: string | undefined, siblings: string[]): TestNameProblem | undefined {
  const n = (input ?? '').trim();
  if (!n) return 'empty';
  if (/[\\/]/.test(n)) return 'slash';
  if (n === '.' || n === '..') return 'dots';
  if (/[:*?"<>|\x00-\x1f]/.test(n)) return 'chars';
  if (/[. ]$/.test(n)) return 'trailing';
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(n)) return 'reserved';
  if (siblings.some((s) => s.toLowerCase() === n.toLowerCase())) return 'exists';
  return undefined;
}
