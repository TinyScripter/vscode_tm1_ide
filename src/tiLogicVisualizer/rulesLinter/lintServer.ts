/**
 * Async server-side Rules linter.
 *
 * Extracted from `rulesLinter.ts` in Post-H17 #6 split.
 */

import { parseRules } from '../rulesParser';
import type { ApiRequestFn, BracketDimRef, DbCall, RulesLintDiagnose } from './types';
import { extractBracketRefs, parseBracketDimRefs, validateBracketRefSyntax } from './brackets';
import { extractDbCalls } from './dbCalls';
import { parseBody, parseODataValueBody } from '../../tm1Rest/parseRest';
import { encodeODataKey } from '../../utils/odataKey';
import { normalizeElementName, attributeStringValues } from '../../utils/tm1ElementName';
import { mapLimit } from '../../utils/mapLimit';
import { isOk } from '../../tm1Rest/httpError';

export {};

/**
 * Max simultaneous REST calls per lint run.
 *
 * The request list is derived from server data (one `Elements` load per cube
 * dimension), so an unbounded fan-out scales with the model, not with the rule
 * being edited: 30 dimensions à 100k elements meant 30 parallel full-element
 * payloads — triggered by Diagnostics, without any user action. Kept low
 * deliberately; lint latency matters far less than not stampeding a shared
 * extension host and a production TM1 server.
 */
export const RULES_LINT_FETCH_CONCURRENCY = 4;

/**
 * How long server data read for the lint stays reused. The lint runs after every
 * typing pause (300 ms in `.rux`, 1.2 s in the rule editor) and used to reload
 * every element of every dimension the rules name each time — several MB per
 * pause at 100k elements. Short on purpose: an element added meanwhile shows as
 * "not found" for at most this long.
 */
const SERVER_DATA_TTL_MS = 30_000;
type Loaded<T> = T | 'not-found' | undefined;
const serverData = new Map<string, { at: number; value: Promise<Loaded<unknown>> }>();

/**
 * GET `path` and parse it; 404 = 'not-found', any other failure = undefined (not
 * kept, so the next lint asks again). With a `scope` (`cacheScope(cfg)`) the
 * parsed answer is reused for {@link SERVER_DATA_TTL_MS}.
 */
function load<T>(api: ApiRequestFn, scope: string | undefined, path: string,
  parse: (res: { statusCode: number; body: string }) => T): Promise<Loaded<T>> {
  const fetchIt = async (): Promise<Loaded<T>> => {
    try {
      const res = await api('GET', path);
      if (res.statusCode === 404) { return 'not-found'; }
      return isOk(res) ? parse(res) : undefined;
    } catch { return undefined; /* network error — skip */ }
  };
  if (scope === undefined) { return fetchIt(); }
  const now = Date.now();
  for (const [k, e] of serverData) { if (now - e.at > SERVER_DATA_TTL_MS) { serverData.delete(k); } }
  const key = `${scope}\u0000${path}`;
  const hit = serverData.get(key);
  if (hit) { return hit.value as Promise<Loaded<T>>; }
  const value = fetchIt();
  serverData.set(key, { at: now, value });
  // Only our own entry: a slow failure must not drop a newer request's entry.
  void value.then(v => { if (v === undefined && serverData.get(key)?.value === value) { serverData.delete(key); } });
  return value;
}

/**
 * Drop the kept answers of one server (scopes start with `<serverUrl>|`, see
 * `cacheScope`), or of all servers: an object created or deleted there must
 * not stay "not found" for the rest of the TTL.
 */
export function forgetRulesLintServerData(serverUrl?: string): void {
  for (const k of serverData.keys()) {
    if (serverUrl === undefined || k.startsWith(`${serverUrl}|`)) { serverData.delete(k); }
  }
}

/** Element names plus alias values, normalized the way TM1 compares them. */
function elementNameSet(res: { statusCode: number; body: string }): Set<string> {
  const names = new Set<string>();
  for (const e of parseODataValueBody<{ Name: string; Attributes?: unknown }>(res)) {
    names.add(normalizeElementName(String(e.Name)));
    for (const alias of attributeStringValues(e.Attributes)) {
      names.add(normalizeElementName(alias));
    }
  }
  return names;
}

/**
 * Above this many elements the lint asks the server for each literal instead of
 * loading the element list. Measured 2026-12-05 (11.8): one rule editor open
 * pulled 33.3 MB for a 212k-element dimension to check a handful of names,
 * while `Elements('<literal>')` answers in 1 ms and resolves case, whitespace
 * and aliases itself (v11 and v12; unknown = 404).
 */
const ELEMENT_LIST_MAX = 5000;

interface ElementTarget { key: string; hierPath: string; literals: Set<string> }

/**
 * Per target: the normalized names the checks may accept, or 'not-found' when
 * the hierarchy does not exist. No entry = could not be read, no diagnosis.
 * Two flat passes, so the fan-out stays at RULES_LINT_FETCH_CONCURRENCY.
 */
async function knownElements(api: ApiRequestFn, scope: string | undefined,
  targets: ElementTarget[]): Promise<Map<string, Set<string> | 'not-found'>> {
  const known = new Map<string, Set<string> | 'not-found'>();
  const lookups: Array<{ t: ElementTarget; literal: string; found: Set<string> }> = [];
  await mapLimit(targets, RULES_LINT_FETCH_CONCURRENCY, async (t) => {
    const card = await load(api, scope, `${t.hierPath}?$select=Cardinality`,
      (res) => Number(parseBody<{ Cardinality?: number }>(res).Cardinality));
    if (card === 'not-found') { known.set(t.key, card); return; }
    if (typeof card === 'number' && card > ELEMENT_LIST_MAX) {
      const found = new Set<string>();
      known.set(t.key, found);
      for (const literal of t.literals) { lookups.push({ t, literal, found }); }
      return;
    }
    // Match TM1 semantics: names are case- and whitespace-insensitive, and
    // alias (string-attribute) values are valid element references too.
    const names = await load(api, scope, `${t.hierPath}/Elements?$select=Name,Attributes`, elementNameSet);
    if (names !== undefined) { known.set(t.key, names); }
  });
  await mapLimit(lookups, RULES_LINT_FETCH_CONCURRENCY, async ({ t, literal, found }) => {
    const hit = await load(api, scope, `${t.hierPath}/Elements('${encodeODataKey(literal)}')?$select=Name`, () => true);
    // Only a 404 is "not found"; a failed lookup must not produce a warning.
    if (hit !== 'not-found') { found.add(normalizeElementName(literal)); }
  });
  return known;
}

interface LineServerData {
  lineIndex: number;
  dbCalls: DbCall[];
  bracketRefs: Array<{ dimRefs: BracketDimRef[] }>;
}

export async function lintRulesServer(
  text: string,
  api: ApiRequestFn,
  /** `cacheScope(cfg)` of the connection — enables reuse of server data across lint runs. */
  scope?: string,
): Promise<RulesLintDiagnose[]> {
  const ast = parseRules(text);
  const diags: RulesLintDiagnose[] = [];

  const cubeOriginal = new Map<string, string>();
  const dimOriginal  = new Map<string, string>();
  // dimLc → (hierLc → originalHierName) for explicit 'Dim':'Hier':'Elem' refs.
  const hierOriginal = new Map<string, Map<string, string>>();
  const lineData: LineServerData[] = [];
  // Literals to check, per `dimLc` and per `dimLc\u0000hierLc`.
  const literals = new Map<string, Set<string>>();
  const want = (key: string, names: string[]): void => {
    let set = literals.get(key);
    if (set === undefined) { set = new Set(); literals.set(key, set); }
    for (const n of names) { set.add(n); }
  };

  for (const l of ast.lines) {
    if (l.isBlank || l.isComment || l.isSkipcheck || l.isFeedstrings || l.isUndefvals || l.isFeedersMarker) { continue; }

    const dbCalls = extractDbCalls(l.trimmed);
    const rawRefs = extractBracketRefs(l.trimmed);

    const bracketRefs: LineServerData['bracketRefs'] = [];
    for (const content of rawRefs) {
      if (validateBracketRefSyntax(content) === null && content.includes("'")) {
        const dimRefs = parseBracketDimRefs(content);
        if (dimRefs.length > 0) {
          bracketRefs.push({ dimRefs });
          for (const { dim, hier, elems } of dimRefs) {
            const lc = dim.toLowerCase();
            if (!dimOriginal.has(lc)) { dimOriginal.set(lc, dim); }
            want(hier === undefined ? lc : `${lc}\u0000${hier.toLowerCase()}`, elems);
            if (hier !== undefined) {
              let hm = hierOriginal.get(lc);
              if (hm === undefined) { hm = new Map(); hierOriginal.set(lc, hm); }
              const hlc = hier.toLowerCase();
              if (!hm.has(hlc)) { hm.set(hlc, hier); }
            }
          }
        }
      }
    }

    for (const call of dbCalls) {
      if (call.cubeName !== null && call.args.length >= 2) {
        const lc = call.cubeName.toLowerCase();
        if (!cubeOriginal.has(lc)) { cubeOriginal.set(lc, call.cubeName); }
      }
    }

    const hasRelevantDb = dbCalls.some(c => c.cubeName !== null && c.args.length >= 2);
    if (hasRelevantDb || bracketRefs.length > 0) {
      lineData.push({ lineIndex: l.lineIndex, dbCalls, bracketRefs });
    }
  }

  if (cubeOriginal.size === 0 && dimOriginal.size === 0) { return []; }

  const cubeDimDetails = new Map<string, string[] | 'not-found'>();
  await mapLimit([...cubeOriginal.entries()], RULES_LINT_FETCH_CONCURRENCY, async ([lc, orig]) => {
    const dims = await load(api, scope, `Cubes('${encodeODataKey(orig)}')/Dimensions?$select=Name`,
      (res) => parseODataValueBody<{ Name: string }>(res).map((d) => String(d.Name)));
    if (dims !== undefined) { cubeDimDetails.set(lc, dims); }
  });

  for (const { dbCalls } of lineData) {
    for (const call of dbCalls) {
      if (call.cubeName === null) { continue; }
      const dims = cubeDimDetails.get(call.cubeName.toLowerCase());
      if (!Array.isArray(dims) || call.args.length !== dims.length + 1) { continue; }
      for (let i = 1; i < call.args.length; i++) {
        const arg = call.args[i].trim();
        if (!arg.startsWith("'") || !arg.endsWith("'") || arg.length < 3) { continue; }
        if (arg.slice(1, -1).includes("'")) { continue; }
        const dimIdx = i - 1;
        if (dimIdx < dims.length) {
          const dim = dims[dimIdx];
          const lc = dim.toLowerCase();
          if (!dimOriginal.has(lc)) { dimOriginal.set(lc, dim); }
          want(lc, [arg.slice(1, -1)]);
        }
      }
    }
  }

  const dimElements = await knownElements(api, scope, [...dimOriginal.entries()].map(([lc, orig]) => {
    const enc = encodeODataKey(orig);
    return { key: lc, hierPath: `Dimensions('${enc}')/Hierarchies('${enc}')`, literals: literals.get(lc) ?? new Set() };
  }));

  // Explicit hierarchies from 'Dim':'Hier':'Elem': hierarchy list per dim +
  // element set per (dim, hier) — every hierarchy has its own elements.
  // Two bounded passes instead of one nested fan-out: nested
  // `mapLimit` calls would multiply (outer × inner), flattening
  // keeps the upper bound at exactly RULES_LINT_FETCH_CONCURRENCY.
  const dimHierNames = new Map<string, Set<string> | 'not-found'>();
  await mapLimit([...hierOriginal.keys()], RULES_LINT_FETCH_CONCURRENCY, async (dimLc) => {
    const dimOrig = dimOriginal.get(dimLc);
    if (dimOrig === undefined) { return; }
    const hiers = await load(api, scope, `Dimensions('${encodeODataKey(dimOrig)}')/Hierarchies?$select=Name`,
      (res) => new Set(parseODataValueBody<{ Name: string }>(res).map((h) => String(h.Name).toLowerCase())));
    if (hiers !== undefined) { dimHierNames.set(dimLc, hiers); }
  });

  const hierTargets: Array<{ dimLc: string; dimOrig: string; hierLc: string; hierOrig: string }> = [];
  for (const [dimLc, hiers] of hierOriginal.entries()) {
    const dimOrig = dimOriginal.get(dimLc);
    const hierSet = dimHierNames.get(dimLc);
    if (dimOrig === undefined || !(hierSet instanceof Set)) { continue; }
    for (const [hierLc, hierOrig] of hiers.entries()) {
      if (hierSet.has(hierLc)) { hierTargets.push({ dimLc, dimOrig, hierLc, hierOrig }); }
    }
  }

  // A 404 here yields 'not-found'; the checks below only use a Set.
  const hierElements = await knownElements(api, scope, hierTargets.map(({ dimLc, dimOrig, hierLc, hierOrig }) => {
    const key = `${dimLc}\u0000${hierLc}`;
    return {
      key, hierPath: `Dimensions('${encodeODataKey(dimOrig)}')/Hierarchies('${encodeODataKey(hierOrig)}')`,
      literals: literals.get(`${dimLc}\u0000${hierLc}`) ?? new Set(),
    };
  }));

  for (const { lineIndex, dbCalls, bracketRefs } of lineData) {
    for (const call of dbCalls) {
      if (call.cubeName === null || call.args.length < 2) { continue; }
      const lc = call.cubeName.toLowerCase();
      const dims = cubeDimDetails.get(lc);

      if (dims === 'not-found') {
        diags.push({
          line: lineIndex,
          messageKey: `Cube '{0}' was not found on the server.`,
          messageArgs: [call.cubeName],
          severity: 'warning',
          ruleId: 'db-unknown-cube',
        });
      } else if (Array.isArray(dims)) {
        const expected = dims.length + 1;
        if (call.args.length !== expected) {
          diags.push({
            line: lineIndex,
            messageKey: `DB('{0}') expects {1} arguments ({2} dimension(s)), but got {3}.`,
            messageArgs: [call.cubeName, expected, dims.length, call.args.length],
            severity: 'error',
            ruleId: 'db-arg-count-mismatch',
          });
        } else {
          for (let i = 1; i < call.args.length; i++) {
            const arg = call.args[i].trim();
            if (!arg.startsWith("'") || !arg.endsWith("'") || arg.length < 3) { continue; }
            const inner = arg.slice(1, -1);
            if (inner.includes("'")) { continue; }
            const dimIdx = i - 1;
            const dim = dims[dimIdx];
            const elemSet = dimElements.get(dim.toLowerCase());
            if (elemSet instanceof Set && !elemSet.has(normalizeElementName(inner))) {
              diags.push({
                line: lineIndex,
                messageKey: `Element '{0}' in dimension '{1}' (DB() arg {2}) not found.`,
                messageArgs: [inner, dim, i + 1],
                severity: 'warning',
                ruleId: 'db-element-not-found',
              });
            }
          }
        }
      }
    }

    for (const { dimRefs } of bracketRefs) {
      for (const { dim, hier, elems } of dimRefs) {
        const dimLc = dim.toLowerCase();
        const elemSet = dimElements.get(dimLc);

        if (elemSet === 'not-found') {
          diags.push({
            line: lineIndex,
            messageKey: `Dimension '{0}' was not found on the server.`,
            messageArgs: [dim],
            severity: 'error',
            ruleId: 'dimension-not-found',
          });
          continue;
        }

        // 'Dim':'Hier':'Elem' — validate the hierarchy, then check the elements against THIS
        // hierarchy (every hierarchy has its own elements).
        if (hier !== undefined) {
          const hierLc = hier.toLowerCase();
          const hierSet = dimHierNames.get(dimLc);
          if (hierSet instanceof Set && !hierSet.has(hierLc)) {
            diags.push({
              line: lineIndex,
              messageKey: `Hierarchy '{0}' in dimension '{1}' was not found on the server.`,
              messageArgs: [hier, dim],
              severity: 'error',
              ruleId: 'hierarchy-not-found',
            });
            continue;
          }
          const hElems = hierElements.get(`${dimLc}\u0000${hierLc}`);
          if (hElems instanceof Set) {
            for (const elem of elems) {
              if (!hElems.has(normalizeElementName(elem))) {
                diags.push({
                  line: lineIndex,
                  messageKey: `Element '{0}' in dimension '{1}' hierarchy '{2}' not found.`,
                  messageArgs: [elem, dim, hier],
                  severity: 'warning',
                  ruleId: 'element-not-found',
                });
              }
            }
          }
          continue;
        }

        if (elemSet instanceof Set) {
          for (const elem of elems) {
            if (!elemSet.has(normalizeElementName(elem))) {
              diags.push({
                line: lineIndex,
                messageKey: `Element '{0}' in dimension '{1}' not found.`,
                messageArgs: [elem, dim],
                severity: 'warning',
                ruleId: 'element-not-found',
              });
            }
          }
        }
      }
    }
  }

  return diags;
}
