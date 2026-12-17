import { TiKnownSignature } from '../../tiSignatures';
import { TraverseContext } from '../types';
import { isNumericLiteral, isStringLiteral } from '../helpers/expressions';

/**
 * `wrong-arg-count` + `wrong-param-type` for one call against its signature.
 * Shared by the call statement (visit-function-call) and calls nested in an
 * expression (check-unknown-call-in-expression).
 */
export function checkCallArgs(sig: TiKnownSignature, args: string[], line: number, ctx: TraverseContext): void {
  const { diagnostics, variableTypes } = ctx;
  // Rule 'wrong-arg-count': check argument count against known signature
  const argCount = args.length;
  if (argCount < sig.minParams || argCount > sig.maxParams) {
    let expected: string;
    if (sig.minParams === sig.maxParams) {
      expected = `${sig.minParams}`;
    } else if (sig.maxParams === Infinity) {
      expected = `at least ${sig.minParams}`;
    } else {
      expected = `${sig.minParams}–${sig.maxParams}`;
    }
    diagnostics.push({
      line,
      severity: 'error',
      ruleId: 'wrong-arg-count',
      messageKey: `Function '{0}' expects {1} argument(s), but received {2}.`,
      messageArgs: [sig.name, expected, argCount],
    });
  }
  // Rule 'wrong-param-type': check each argument against expected param type.
  // Variadic functions (maxParams === Infinity, e.g. TextOutput/ASCIIOutput whose
  // last param `ValueN:string` repeats) must check EVERY arg — not just the first
  // `params.length` — against that trailing param type, or a numeric passed to a
  // string-typed variadic slot slips through unflagged.
  const lastIdx = sig.params.length - 1;
  const variadic = !Number.isFinite(sig.maxParams);
  const paramCount = variadic ? args.length : Math.min(args.length, sig.params.length);
  for (let i = 0; i < paramCount; i++) {
    const expectedType = sig.params[Math.min(i, lastIdx)].type;
    if (expectedType === 'any') continue;

    const arg = args[i].trim();
    let actualType: 'string' | 'numeric' | undefined;

    if (expectedType === 'string') {
      if (isNumericLiteral(arg)) {
        actualType = 'numeric';
      } else if (/^[A-Za-zÄÖÜäöüß_][A-Za-zÄÖÜäöüß0-9_]*$/.test(arg)) {
        const varInfo = variableTypes.get(arg.toLowerCase());
        if (varInfo && varInfo.type === 'numeric') {
          actualType = 'numeric';
        }
      }
    } else if (expectedType === 'numeric') {
      if (isStringLiteral(arg)) {
        actualType = 'string';
      } else if (/^[A-Za-zÄÖÜäöüß_][A-Za-zÄÖÜäöüß0-9_]*$/.test(arg)) {
        const varInfo = variableTypes.get(arg.toLowerCase());
        if (varInfo && varInfo.type === 'string') {
          actualType = 'string';
        }
      }
    }

    if (actualType) {
      diagnostics.push({
        line,
        severity: 'error',
        ruleId: 'wrong-param-type',
        messageKey: `Function '{0}': parameter {1} expects type '{2}', but received '{3}'.`,
        messageArgs: [sig.name, i + 1, expectedType, actualType],
      });
    }
  }
}
