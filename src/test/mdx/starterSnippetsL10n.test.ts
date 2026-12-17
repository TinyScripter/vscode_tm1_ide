// E2E x-F7: the MDX starter snippets showed English in a German UI. Every
// description (and every label that is prose, not MDX) needs a `snip:` entry.
import { describe, it, expect } from 'vitest';
import { STARTER_SNIPPETS } from '../../mdx/starterSnippets';
import { buildMdxRunnerL10n } from '../../commands/mdx/mdxRunnerL10n';

describe('MDX starter snippets are localizable', () => {
  it('every description has a snip: key', () => {
    const map = buildMdxRunnerL10n();
    const missing = STARTER_SNIPPETS.map(s => s.description).filter(d => !(('snip:' + d) in map));
    expect(missing).toEqual([]);
  });

  it('every label is either MDX vocabulary or has a snip: key', () => {
    // Labels made of MDX keywords stay as they are in every language.
    const MDX_LABELS = new Set(['NON EMPTY + WHERE', 'Top 10', 'CROSSJOIN', 'TM1SUBSETALL']);
    const map = buildMdxRunnerL10n();
    const missing = STARTER_SNIPPETS.map(s => s.label).filter(l => !MDX_LABELS.has(l) && !(('snip:' + l) in map));
    expect(missing).toEqual([]);
  });
});
