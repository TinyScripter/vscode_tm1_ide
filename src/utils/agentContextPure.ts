// The text an AI agent gets for a piece of rule or TI code. The agent usually
// reaches the TM1 server only over MCP, so the text names the server and the
// object the code belongs to. English on purpose: it is a prompt, not UI.

export interface AgentContext {
  /** Name of the server profile; left out when the editor is not bound to a server. */
  server?: string;
  /** 'Cube rules "Sales"' or 'Process "Load.Sales", section Prolog'. */
  object: string;
  language: 'ti' | 'tm1rules';
  code: string;
  startLine: number;
  endLine: number;
  /** The editor holds changes the server does not have yet. */
  unsaved: boolean;
}

export function buildAgentContext(ctx: AgentContext): string {
  const code = ctx.code.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const lines = ctx.startLine === ctx.endLine ? `line ${ctx.startLine}` : `lines ${ctx.startLine}-${ctx.endLine}`;
  // A fence must be longer than any backtick run in the code.
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map(m => m[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return [
    ...(ctx.server ? [`TM1 server: ${ctx.server}`] : []),
    `${ctx.object}, ${lines}`,
    ...(ctx.unsaved ? ['Note: the editor has unsaved changes; the version on the server may differ.'] : []),
    '',
    `${fence}${ctx.language}`,
    code,
    fence,
    '',
  ].join('\n');
}

/** Is dotted version `version` at least `min`? */
export function versionAtLeast(version: string, min: string): boolean {
  const a = version.split('.').map(n => parseInt(n, 10) || 0);
  const b = min.split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < b.length; i++) {
    if ((a[i] ?? 0) !== b[i]) { return (a[i] ?? 0) > b[i]; }
  }
  return true;
}
