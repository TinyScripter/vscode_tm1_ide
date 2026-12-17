import * as vscode from 'vscode';
import { buildFunctionDoc } from './functionDocMarkdown';
import { KNOWN_SIGNATURES, docUrlFor } from '../tiLogicVisualizer/tiSignatures';
import { isV12Active } from '../utils/v12Mode';
import { serverConfigForUri } from './serverConfigForFile';

export class Tm1SignatureHelpProvider implements vscode.SignatureHelpProvider {
  provideSignatureHelp(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): vscode.SignatureHelp | undefined {
    const lineText = document.lineAt(position.line).text;
    const textBefore = lineText.substring(0, position.character);

    const call = innermostCall(textBefore);
    if (!call) { return undefined; }
    const { name: funcName, commas: commaCount } = call;

    const knownSig = KNOWN_SIGNATURES.get(funcName.toLowerCase());
    if (!knownSig) { return undefined; }

    const paramList = knownSig.params.map(p => `${p.name}: ${p.type}`).join(', ');
    const help = new vscode.SignatureHelp();
    const si = new vscode.SignatureInformation(
      `${knownSig.name}(${paramList}) → ${knownSig.returnType}`,
      buildFunctionDoc(
        knownSig.description,
        docUrlFor(knownSig, isV12Active(serverConfigForUri(document.uri))),
        knownSig.deprecatedInV12 === true,
      ),
    );
    si.parameters = knownSig.params.map(p =>
      new vscode.ParameterInformation(`${p.name}: ${p.type}`, p.doc ?? '')
    );
    help.signatures = [si];
    help.activeSignature = 0;
    help.activeParameter = Math.min(commaCount, knownSig.params.length - 1);
    return help;
  }
}

/**
 * The open call the cursor sits in, read forward through the line: quotes
 * (with the doubled `''` escape) hide parens and commas, and a `#` outside a
 * string ends the code (E2E x-F3, x-F4). Reading backward lost the string state.
 */
export function innermostCall(textBefore: string): { name: string; commas: number } | undefined {
  const stack: Array<{ name: string; commas: number }> = [];
  let inString = false;
  for (let i = 0; i < textBefore.length; i++) {
    const ch = textBefore[i];
    if (inString) {
      if (ch === "'") {
        if (textBefore[i + 1] === "'") { i++; } else { inString = false; }
      }
      continue;
    }
    if (ch === "'") { inString = true; }
    else if (ch === '#') { return undefined; }
    else if (ch === '(') {
      // An anonymous paren keeps its slot so its `)` pops the right frame.
      stack.push({ name: /([a-zA-Z_]\w*)\s*$/.exec(textBefore.slice(0, i))?.[1] ?? '', commas: 0 });
    } else if (ch === ')') { stack.pop(); }
    else if (ch === ',' && stack.length) { stack[stack.length - 1].commas++; }
  }
  const top = stack[stack.length - 1];
  return top?.name ? top : undefined;
}
