// src/webviewClient/transactionLog/protocol.ts
// Messages between the transaction log window and the host (`commands/transactionLog.ts`).

/** One row, as the host delivers it from `TransactionLogEntries`. */
export interface TxRow {
  TimeStamp?: string;
  User?: string;
  Cube?: string;
  Tuple?: string[];
  OldValue?: string | number | null;
  NewValue?: string | number | null;
  StatusMessage?: string | null;
}

/** What goes to the host when rolling back — congruent with `UndoEntry`. */
export type TxUndoEntry = Pick<TxRow, 'TimeStamp' | 'Cube' | 'Tuple' | 'OldValue' | 'NewValue'>;

export type WebviewToHost =
  | {
      type: 'load'; fromLocal?: string; toLocal?: string; hours?: number; top: number;
      cube: string; user: string; element: string; includeControl: boolean; seq?: number;
      /** Element per cube dimension, '' = any (only with a cube). */
      positions?: string[];
    }
  | { type: 'openCell'; cube: string; tuple: string[] }
  | { type: 'undo'; entries: TxUndoEntry[] }
  | { type: 'names' }
  | { type: 'cubeDims'; cube: string }
  | { type: 'dimElements'; dim: string };

export interface HostToWebview {
  seq?: number;
  entries?: TxRow[];
  total?: number;
  fromLocal?: string;
  toLocal?: string;
  error?: string;
  undoDone?: boolean;
  reload?: boolean;
  /** The server's cubes and users, for the suggestion lists before any search. */
  names?: { cubes: string[]; users: string[] };
  /** Dimensions of the picked cube, in cube order. */
  cubeDims?: { cube: string; dims: string[] };
  /** Element names of a dimension's same-named hierarchy, for its filter picker. */
  dimElements?: { dim: string; names: string[] };
}

/** `window.__tx`: texts and threshold from the host, so that the window has no second source. */
export interface TxBootstrap {
  texts: {
    all: string; empty: string; loading: string; undo: string; shown: string; inWindow: string;
    truncated: string; load: string; wideSpan: string;
  };
  warnSpanHours: number;
}
