// Guard for the rights markers (E2E w-nonadmin): `.nosec` (last) on nodes
// whose security entries the user may not use (F3), `.ro` (before it) on the
// Processes category when the user may not create processes (O3, Bedrock).
// Every OTHER menu entry must match the node exactly as before; the entries a
// marker targets must drop out. package.json anchors its
// `viewItem` regexes with `$`, so a clause that was not widened would silently
// lose a menu item for every non-admin user — no gate sees that otherwise.
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import * as path from 'path';
import { buildContextValue, setRightsResolver, type Tm1NodeType } from '../providers/tm1TreeNodes';

const ROOT = path.resolve(__dirname, '..', '..');
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
  contributes: { menus: Record<string, { command?: string; submenu?: string; when?: string }[]> };
};

function compileWhen(when: string): (v: string) => boolean {
  const js = when
    .replace(/viewItem\s*=~\s*(\/(?:[^/\\]|\\.)*\/)/g, '($1.test(v))')
    .replace(/viewItem\s*==\s*([A-Za-z0-9_.-]+)/g, (_m, lit: string) => `(v === ${JSON.stringify(lit)})`)
    .replace(/viewItem\s*!=\s*([A-Za-z0-9_.-]+)/g, (_m, lit: string) => `(v !== ${JSON.stringify(lit)})`)
    .replace(/\bview\s*==\s*[A-Za-z0-9_.]+/g, 'true')
    .replace(/\bview\s*!=\s*[A-Za-z0-9_.]+/g, 'true')
    .replace(/\b(?:tm1|config|resourceLangId|listMultiSelection|isWorkspaceTrusted|explorerResourceIsFolder|resourceExtname|resourceFilename|editorLangId)[A-Za-z0-9_.]*(?:\s*(?:==|!=|=~)\s*(?:\/(?:[^/\\]|\\.)*\/|'[^']*'|[A-Za-z0-9_.-]+))?/g, 'true');
  if (/view(Item)?\b/.test(js)) { throw new Error(`unknown when form: ${when}`); }
  return new Function('v', `return !!(${js});`) as (v: string) => boolean;
}

const isSecurity = (c: string): boolean => c.startsWith('tm1.security.') || c === 'tm1.refreshSecurity';
const isBedrock = (c: string): boolean => c.startsWith('tm1.bedrock.');

/** Every contextValue the marked node kinds can carry, built by the real builder. */
function samples(deny: boolean, denyModel = false): string[] {
  setRightsResolver(() => ({ security: !deny, model: !denyModel }));
  const out = new Set<string>();
  const add = (t: Tm1NodeType, label: string, meta: Record<string, unknown>) =>
    out.add(buildContextValue(t, label, { serverId: 's', ...meta }));
  for (const connected of [true]) {
    for (const isV12 of [false, true]) {
      for (const fromAdmin of [false, true]) add('serverRoot', 'S', { connected, isV12, fromAdmin });
    }
  }
  for (const categoryKey of ['Cubes', 'Dimensions', 'Processes']) {
    for (const bedrock of [false, true]) for (const grouped of [false, true]) for (const ctlShown of [false, true]) {
      add('category', categoryKey, { categoryKey, bedrock, grouped, ctlShown });
    }
  }
  for (const grouped of [false, true]) add('processGroup', 'g', { grouped });
  for (const n of ['d', '}d']) { add('dimension', n, { dimName: n }); add('hierarchy', n, { dimName: n, hierName: n }); }
  add('cubeDimension', 'd', {});
  for (const n of ['c', '}c']) for (const loaded of [undefined, true, false]) for (const hasPicklistCube of [false, true]) {
    add('cube', n, { cubeName: n, loaded, hasPicklistCube });
  }
  return [...out];
}

const entries = Object.values(pkg.contributes.menus).flat()
  .filter((i) => typeof i.when === 'string' && /viewItem/.test(i.when))
  .map((i) => ({ id: i.command ?? i.submenu ?? '?', match: compileWhen(i.when as string) }));

describe('security menus and the .nosec marker', () => {
  afterEach(() => setRightsResolver(() => ({ security: true, model: true })));

  it('the marker only appears when access is denied, and always last', () => {
    expect(samples(false).some((v) => v.includes('.nosec'))).toBe(false);
    expect(samples(true).every((v) => v.endsWith('.nosec'))).toBe(true);
  });

  it('every other menu entry matches a marked node exactly like an unmarked one', () => {
    const allowed = samples(false);
    const marked = (v: string, ro: boolean, nosec: boolean): string =>
      `${v}${ro && v.startsWith('category-processes') ? '.ro' : ''}${nosec ? '.nosec' : ''}`;
    const broken: string[] = [];
    for (const e of entries.filter((x) => !isSecurity(x.id) && !isBedrock(x.id))) {
      for (const v of allowed) {
        for (const [ro, nosec] of [[false, true], [true, false], [true, true]] as const) {
          if (e.match(v) !== e.match(marked(v, ro, nosec))) broken.push(`${e.id} on ${marked(v, ro, nosec)}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it('the builder puts .ro only on the Processes category, before .nosec', () => {
    const both = samples(true, true);
    expect(both.filter((v) => v.includes('.ro')).every((v) => v.startsWith('category-processes') && v.endsWith('.ro.nosec'))).toBe(true);
    expect(both.some((v) => v.includes('.ro'))).toBe(true);
  });

  it('Bedrock entries show without .ro and drop out with it', () => {
    const br = entries.filter((x) => isBedrock(x.id));
    expect(br.length).toBeGreaterThanOrEqual(3);
    for (const e of br) {
      expect(samples(false).some((v) => e.match(v)), e.id).toBe(true);
      expect(samples(false, true).some((v) => e.match(v)), e.id).toBe(false);
      // A SecurityAdmin-less user with model rights (DataAdmin) keeps them.
      expect(samples(true, false).some((v) => e.match(v)), e.id).toBe(true);
    }
  });

  it('security entries show without the marker and drop out with it', () => {
    const sec = entries.filter((x) => isSecurity(x.id));
    expect(sec.length).toBeGreaterThanOrEqual(7);
    for (const e of sec) {
      expect(samples(false).some((v) => e.match(v)), e.id).toBe(true);
      expect(samples(true).some((v) => e.match(v)), e.id).toBe(false);
    }
  });
});
