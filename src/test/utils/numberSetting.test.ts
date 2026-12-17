// readNumberSetting + guards: a text value in a numeric setting used to reach
// setInterval as NaN (E2E w-cfg-F1) or print "NaN total diffs" (w-cfg-F4).
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { readNumberSetting, NUMBER_SETTINGS } from '../../utils/numberSetting';

function setting(value: unknown): void {
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: () => value } as never);
}

describe('readNumberSetting', () => {
  it('falls back for text, NaN, Infinity and a missing value', () => {
    for (const v of ['abc', '3000', NaN, Infinity, undefined, null]) {
      setting(v);
      expect(readNumberSetting('tm1.threadRefreshMs')).toBe(2000);
      expect(readNumberSetting('tm1.tests.maxDiffRows')).toBe(2000);
    }
  });

  it('keeps a number and clamps it to the schema bounds', () => {
    setting(4000);
    expect(readNumberSetting('tm1.messageLogRefreshMs')).toBe(4000);
    setting(10);
    expect(readNumberSetting('tm1.messageLogRefreshMs')).toBe(250);
    setting(-1);
    expect(readNumberSetting('tm1.tests.maxDiffRows')).toBe(0);
    setting(500);
    expect(readNumberSetting('tm1.connectTimeoutMs')).toBe(1000);
    setting(99);
    expect(readNumberSetting('tm1.maxSockets')).toBe(16);
  });
});

describe('numeric settings', () => {
  const ROOT = path.resolve(__dirname, '../../..');
  const SRC = path.join(ROOT, 'src');

  it('the table matches the package.json schema, and lists every numeric setting', () => {
    const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const cfgs = Array.isArray(pj.contributes.configuration) ? pj.contributes.configuration : [pj.contributes.configuration];
    const schema: Record<string, { type?: string; default?: number; minimum?: number; maximum?: number }> =
      Object.assign({}, ...cfgs.map((c: { properties?: object }) => c.properties ?? {}));
    const numeric = Object.keys(schema).filter(k => schema[k].type === 'number' || schema[k].type === 'integer').sort();
    expect(Object.keys(NUMBER_SETTINGS).sort()).toEqual(numeric);
    for (const [k, spec] of Object.entries(NUMBER_SETTINGS) as Array<[string, { def: number; min?: number; max?: number }]>) {
      expect({ def: spec.def, min: spec.min, max: spec.max }, k)
        .toEqual({ def: schema[k].default, min: schema[k].minimum, max: schema[k].maximum });
    }
  });

  function walk(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'test' && entry.name !== 'node_modules') { walk(p, out); }
      } else if (entry.name.endsWith('.ts')) {
        out.push(p);
      }
    }
    return out;
  }

  it('production code reads them only through readNumberSetting', () => {
    const names = Object.keys(NUMBER_SETTINGS).map(k => k.slice(k.lastIndexOf('.') + 1));
    const re = new RegExp(`get<number>\\(\\s*'(${names.join('|')})'`);
    const offenders = walk(SRC).filter(f => re.test(fs.readFileSync(f, 'utf8')));
    expect(offenders.map(f => path.relative(SRC, f))).toEqual([]);
  });
});
