import { describe, it, expect } from 'vitest';
import { lintRulesServer, RULES_LINT_FETCH_CONCURRENCY } from '../tiLogicVisualizer/rulesLinter/lintServer';
import type { ApiRequestFn } from '../tiLogicVisualizer/rulesLinter';

/**
 * A large dimension is checked literal by literal (`Elements('<name>')`), never
 * by loading its element list: that list was 33 MB for 212k elements on every
 * rule editor open (measured 2026-12-05).
 */
function server(cardinality: number) {
  const state = { calls: [] as string[], peak: 0, inFlight: 0 };
  const api: ApiRequestFn = async (_method, path) => {
    state.calls.push(path);
    state.peak = Math.max(state.peak, ++state.inFlight);
    await new Promise((r) => setTimeout(r, 1));
    state.inFlight--;
    if (path.endsWith('?$select=Cardinality')) { return { statusCode: 200, body: JSON.stringify({ Cardinality: cardinality }) }; }
    const key = /\/Elements\('(.*)'\)\?\$select=Name$/.exec(path);
    if (key) {
      const known = decodeURIComponent(key[1]).toLowerCase().startsWith('known');
      return known ? { statusCode: 200, body: '{"Name":"Known"}' } : { statusCode: 404, body: '{}' };
    }
    return { statusCode: 200, body: JSON.stringify({ value: [{ Name: 'Known 1' }] }) };
  };
  return { api, state };
}

const refs = Array.from({ length: 12 }, (_, i) => `['Big':'known ${i}']`).join(' + ');
const rules = `['Big':'KNOWN 1'] = N: ['Big':'Missing'] + ${refs};`;

describe('lintRulesServer on a large dimension', () => {
  it('asks per literal, reports only the unknown one, and never loads the list', async () => {
    const { api, state } = server(6000);
    const diags = await lintRulesServer(rules, api);

    expect(diags.map((d) => [d.ruleId, d.messageArgs?.[0]])).toEqual([['element-not-found', 'Missing']]);
    expect(state.calls.some((p) => p.includes('/Elements?'))).toBe(false);
    expect(state.calls.filter((p) => p.includes("/Elements('")).length).toBe(14);
    expect(state.peak).toBeLessThanOrEqual(RULES_LINT_FETCH_CONCURRENCY);
  });

  it('keeps the single list load for a small dimension', async () => {
    const { api, state } = server(50);
    const diags = await lintRulesServer(`['Big':'Known 1'] = N: ['Big':'Missing'];`, api);

    expect(diags.map((d) => d.messageArgs?.[0])).toEqual(['Missing']);
    expect(state.calls.filter((p) => p.includes('/Elements?')).length).toBe(1);
    expect(state.calls.some((p) => p.includes("/Elements('"))).toBe(false);
  });
});
