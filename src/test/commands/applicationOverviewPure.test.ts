import { describe, it, expect } from 'vitest';
import JSZip = require('jszip');
import { scanFormulas, scanWorkbook, missingRefs, foreignServers, buildAppRows, buildAppKpis, DEFINED_NAMES } from '../../commands/applicationOverviewPure';
import { toTreeEntry } from '../../tm1Rest/applicationsApi';
import { normalizeElementName } from '../../utils/tm1ElementName';

describe('scanFormulas', () => {
  it('takes only complete string literals, split into server and name, with their sheets', () => {
    const at = (sheet: string, formula: string) => ({ sheet, formula });
    const refs = scanFormulas([
      at('Input', 'DBRW("Srv:Sales",$B$1,"Jan")'),
      at('Report', '_xll.DBRW("Srv:Sales",C2)'),   // same cube, other sheet, PAx prefix
      at('Input', 'DBRW($B$1,"x")'),                // cell reference: nothing to check
      at('Input', 'DBRW("Srv:"&B1,"x")'),           // concatenated: nothing to check
      at('Input', 'SUBNM("Srv:Month","","Jan")'),
      at('Report', 'TM1RPTVIEW("Srv:Sales:12345",0)'),
      at('Input', 'DBR("Srv:",A1)'),                // empty cube name
      at('Input', 'ELLEV("Region",A1)'),            // no server prefix
      at('Input', 'MYDBRW("Srv:Other",1)'),         // not a TM1 function
    ]);
    expect(refs).toEqual([
      { kind: 'dimension', server: 'Srv', name: 'Month', sheets: ['Input'] },
      { kind: 'dimension', server: '', name: 'Region', sheets: ['Input'] },
      { kind: 'cube', server: 'Srv', name: 'Sales', sheets: ['Input', 'Report'] },
    ]);
  });
});

describe('scanFormulas: object argument per function', () => {
  const scan = (formula: string) => scanFormulas([{ sheet: 'S', formula }]).map(({ kind, server, name }) => ({ kind, server, name }));
  it('DBRA/DBSA name a dimension, the write functions name the object after the value', () => {
    expect(scan('DBRA("Srv:Product","A","Caption")')).toEqual([{ kind: 'dimension', server: 'Srv', name: 'Product' }]);
    expect(scan('DBSA("x";"Srv:Product";"A";"Caption")')).toEqual([{ kind: 'dimension', server: 'Srv', name: 'Product' }]);
    expect(scan('DBSW(12,"Srv:Sales","A")')).toEqual([{ kind: 'cube', server: 'Srv', name: 'Sales' }]);
    expect(scan('DBSS("hello","Srv:Sales","A")')).toEqual([{ kind: 'cube', server: 'Srv', name: 'Sales' }]);
    expect(scan('DBS(SUM(A1,B1),"Srv:Sales","A")')).toEqual([{ kind: 'cube', server: 'Srv', name: 'Sales' }]);
    expect(scan('DBS(1,$B$1,"A")')).toEqual([]);
  });
});

describe('scanFormulas: references through the resolver', () => {
  it('keeps a quoted sheet name with a comma whole and resolves names that start with any letter', () => {
    const values: Record<string, string> = { "'A,B'!$B$1": 'Srv:Sales', 'Übersicht_Dim': 'Srv:Month' };
    const refs = scanFormulas([
      { sheet: 'S', formula: 'DBRW(\'A,B\'!$B$1,"x")' },
      { sheet: 'S', formula: 'SUBNM(Übersicht_Dim,"","x")' },
    ], (_sheet, token) => values[token]);
    expect(refs.map(r => `${r.kind}:${r.name}`)).toEqual(['dimension:Month', 'cube:Sales']);
  });
});

describe('missingRefs', () => {
  const cubes = new Set(['sales'].map(normalizeElementName));
  const dims = new Set(['month'].map(normalizeElementName));
  it('checks own-server and unprefixed names, ignores foreign servers, ignores case and spaces', () => {
    const missing = missingRefs([
      { kind: 'cube', server: 'srv', name: 'S ales', sheets: [] },
      { kind: 'cube', server: 'Srv', name: 'Gone', sheets: [] },
      { kind: 'cube', server: 'Other', name: 'Gone', sheets: [] },
      { kind: 'dimension', server: '', name: 'Year', sheets: [] },
    ], 'Srv', cubes, dims);
    expect(missing.map(r => r.name)).toEqual(['Gone', 'Year']);
  });
});

describe('foreignServers', () => {
  it('lists each other server once, ignores our own and unprefixed names', () => {
    const ref = (server: string) => ({ kind: 'cube' as const, server, name: 'X', sheets: [] });
    expect(foreignServers([ref('Srv'), ref('other'), ref(''), ref('O ther'), ref('Archive'), ref('s rv')], 'Srv')).toEqual(['Archive', 'other']);
  });
});

describe('scanWorkbook', () => {
  it('names sheets via workbook.xml + rels, not by part number; non-zip is null', async () => {
    const zip = new JSZip();
    zip.file('xl/workbook.xml', '<sheets><sheet name="Report &amp; Plan" sheetId="1" r:id="rId2"/><sheet name="Input" sheetId="2" r:id="rId1"/></sheets>'
      + '<definedNames><definedName name="x">DBRW(&quot;Srv:Costs&quot;,A1)</definedName></definedNames>');
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>');
    zip.file('xl/worksheets/sheet1.xml', '<c><f>DBRW(&quot;Srv:Sales&quot;,A1)</f></c>');
    zip.file('xl/worksheets/sheet2.xml', '<c><f t="shared" si="0">DBRW(&quot;Srv:Sales&quot;,A1)</f></c>');
    const refs = await scanWorkbook(await zip.generateAsync({ type: 'nodebuffer' }));
    expect(refs?.map(r => [r.name, r.sheets])).toEqual([
      ['Costs', [DEFINED_NAMES]],
      ['Sales', ['Report & Plan', 'Input']],
    ]);
    expect(await scanWorkbook(Buffer.from('not a zip'))).toBeNull();
  });

  it('reads cell references, defined names and concatenations through cached text values', async () => {
    const zip = new JSZip();
    zip.file('xl/workbook.xml', '<sheets><sheet name="Input" sheetId="1" r:id="rId1"/><sheet name="My Setup" sheetId="2" r:id="rId2"/></sheets>'
      + '<definedNames><definedName name="CUBE">\'My Setup\'!$A$1</definedName>'
      + '<definedName name="Dim" localSheetId="0">"Srv:Local"</definedName><definedName name="Dim">"Srv:Global"</definedName>'
      + '<definedName name="Loop">Loop</definedName></definedNames>');
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>');
    zip.file('xl/sharedStrings.xml', '<sst><si><t>Srv:Sales</t></si><si><r><t>Sr</t></r><r><t>v</t></r><rPh><t>x</t></rPh></si><si><t>Plan</t></si></sst>');
    zip.file('xl/worksheets/sheet2.xml', '<sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" s="3"/><c r="C1" t="s"><v>1</v></c>'
      + '<c r="D1" t="str"><f>"Srv:"&amp;"Costs"</f><v>Srv:Costs</v></c><c r="E1" t="s"><v>2</v></c><c r="F1"><v>12</v></c></row></sheetData>');
    zip.file('xl/worksheets/sheet1.xml', '<sheetData>'
      + '<c r="A1"><f>DBRW(CUBE,$B$1)</f></c>'                                   // defined name -> other sheet's cell
      + '<c r="A2"><f>DBRW(\'My Setup\'!$C$1&amp;":"&amp;\'My Setup\'!E1,"x")</f></c>' // concatenation; C1 sits behind an empty <c/>
      + '<c r="A3"><f>VIEW(\'My Setup\'!$D$1,"x")</f></c>'                       // cached formula result
      + '<c r="A4"><f>SUBNM(Dim,"","x")</f></c>'                                  // sheet-local name wins
      + '<c r="A5"><f>TM1RPTTITLE(("Srv:"&amp;"Year"),"x")</f><f>TM1RPTROW($A$9,"Srv:Region")</f></c>'
      + '<c r="A6"><f>DBRW(\'My Setup\'!F1,"x")</f><f>DBRW(Loop,"x")</f><f>DBRW(LEFT($A$1,3),"x")</f></c>' // number, self-loop, function: nothing
      + '</sheetData>');
    const refs = await scanWorkbook(await zip.generateAsync({ type: 'nodebuffer' }));
    expect(refs?.map(r => `${r.kind}:${r.server}:${r.name}`)).toEqual([
      'cube:Srv:Costs', 'dimension:Srv:Local', 'cube:Srv:Plan', 'dimension:Srv:Region', 'cube:Srv:Sales', 'dimension:Srv:Year',
    ]);
  });
});

describe('toTreeEntry', () => {
  it('resolves view references and flags a missing target', () => {
    const ok = toTreeEntry({ '@odata.type': '#ibm.tm1.api.v1.ViewReference', ID: 'v.view', Name: 'v',
      View: { Name: 'v', Cube: { Name: 'Sales' } } }, ['A'], false);
    expect(ok.target).toEqual({ cubeName: 'Sales', viewName: 'v' });
    expect(ok.broken).toBe(false);
    const gone = toTreeEntry({ '@odata.type': '#ibm.tm1.api.v1.CubeReference', ID: 'c.cube', Name: 'c' }, [], false);
    expect(gone.broken).toBe(true);
    const doc = toTreeEntry({ '@odata.type': '#ibm.tm1.api.v1.DocumentReference', ID: 'b.xlsx.blob', Name: 'b.xlsx',
      Document: { Size: 10, LastUpdated: '2021-01-02T00:00:00Z' } }, [], true);
    const [row] = buildAppRows([doc], s => s, '—', n => `${n} B`);
    expect(row.cells).toMatchObject({ size: '10 B', updated: '2021-01-02', private: true, cubes: null, type: 'Excel' });
  });
});

describe('buildAppKpis', () => {
  it('counts folders and one tile per kind present, largest first', () => {
    const e = (type: string, id: string) => ({ type, id, name: id, isPrivate: false, folderPath: [] }) as never;
    const kpis = buildAppKpis([e('folder', 'A'), e('folder', 'B'), e('document', 'a.xlsx.blob'), e('document', 'b.xlsm.blob'),
      e('document', 'c.xlsx.blob'), e('viewRef', 'v.view')], Date.parse('2026-09-27'), s => s, n => `${n} B`);
    expect(kpis.slice(0, 4).map(k => [k.label, k.value])).toEqual([
      ['Folders', '2'], ['Excel', '2'], ['Excel (macros)', '1'], ['View reference', '1'],
    ]);
  });
});
