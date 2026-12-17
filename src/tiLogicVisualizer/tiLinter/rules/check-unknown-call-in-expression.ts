import { KNOWN_SIGNATURES } from '../../tiSignatures';
import { TraverseContext } from '../types';
import { BARE_KEYWORDS } from '../constants';
import { stripStringLiterals, splitByCommaAtDepthZero } from '../helpers/parse';
import { checkCallArgs } from './check-call-args';

/** `Name(` — an identifier directly in front of an opening parenthesis. */
const CALL_RE = /(?<![A-Za-z0-9_.])([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;

/**
 * `unknown-function` for calls nested in an expression string: assignment RHS,
 * IF/ELSEIF/WHILE conditions and the arguments of a call statement. The parser
 * keeps those as text, so the statement-level check in visit-function-call
 * never sees them (`nX = CubeGetN(...)` went unreported).
 *
 * A known call gets the same `wrong-arg-count` / `wrong-param-type` check as a
 * call statement: TM1 refuses `s = SUBST('a');` at compile time (measured
 * 11.8, 2026-12-05), and the linter stayed silent until the save.
 */
export function checkUnknownCallsInExpression(expression: string, line: number, ctx: TraverseContext): void {
  const code = stripStringLiterals(expression);
  CALL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CALL_RE.exec(code)) !== null) {
    const lower = m[1].toLowerCase();
    const sig = KNOWN_SIGNATURES.get(lower);
    if (sig) {
      const args = argsOfCallAt(code, m.index + m[0].length);
      if (args) { checkCallArgs(sig, args, line, ctx); }
      continue;
    }
    if (BARE_KEYWORDS.has(lower) || lower === 'if' || lower === 'while') { continue; }
    ctx.diagnostics.push({
      line,
      severity: 'hint',
      ruleId: 'unknown-function',
      messageKey: `Unknown function '{0}'.`,
      messageArgs: [m[1]],
    });
  }
}

/**
 * Arguments of the call whose opening parenthesis ends right before `start`.
 * `code` has its string literals collapsed to `''`, so a parenthesis or comma
 * here is never inside a string. Null when the call is not closed.
 */
function argsOfCallAt(code: string, start: number): string[] | null {
  let depth = 1;
  for (let i = start; i < code.length; i++) {
    if (code[i] === '(') { depth++; }
    else if (code[i] === ')' && --depth === 0) {
      const inner = code.slice(start, i);
      return inner.trim() === '' ? [] : splitByCommaAtDepthZero(inner);
    }
  }
  return null;
}
