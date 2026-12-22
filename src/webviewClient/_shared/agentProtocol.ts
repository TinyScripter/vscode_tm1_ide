/** The selected code, with 1-based line numbers. */
export interface AgentCodeMsg {
  type: 'sendToAgent';
  target: 'chat' | 'clipboard';
  code: string;
  startLine: number;
  endLine: number;
}
