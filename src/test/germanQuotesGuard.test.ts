// Guard (E2E w-de-F5): German values quote with „…“. The bundle had 233
// straight "…" pairs and 52 mixed „…" pairs; both read as English typography.
// A straight " stays only where it is a character in a list of forbidden
// characters (`" < > |`), not a quote.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import * as path from 'path';

const de = JSON.parse(readFileSync(path.resolve(__dirname, '..', '..', 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>;
const CHAR_LIST = /" < >/;

describe('German bundle quotes', () => {
  it('uses „…“ pairs, no straight or mixed quotes', () => {
    const bad = Object.values(de).filter((v) => {
      if (v.includes('"') && !CHAR_LIST.test(v)) return true;
      let open = false;
      for (const ch of v.replace(CHAR_LIST, '')) {
        if (ch === '„') { if (open) return true; open = true; } else if (ch === '“') { if (!open) return true; open = false; }
      }
      return open;
    });
    expect(bad).toEqual([]);
  });
});
