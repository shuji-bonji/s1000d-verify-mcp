/**
 * サーバを InMemoryTransport で叩き、ツール定義とハンドラの対応、各ツールの応答の形を確かめる。
 * テストデータは自作（券売機）と、テストの中で作る小さな XSD。配布物は使わない。
 */
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { buildServer } from './server.js';
import { clearCaches, disposeValidator } from './services/context.js';
import { tools } from './tools/definitions.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures');
const dm = join(fixtures, 'DMC-KENBAIKI-A-10-20-00-00A-040A-D_002-01_JA-JP.XML');

let client: Client;
let specRoot: string;

/**
 * ツールを呼ぶ。引数の csdbDirs は廃止したので、テストの中で渡した csdbDirs は、その呼び出しの間だけ
 * S1000D_CSDB_DIR に置き換える（CSDB は起動時の設定だけで決まる。設定は呼び出しごとに読み直される）
 */
async function call(name: string, args: Record<string, unknown>) {
  const { csdbDirs, ...rest } = args;
  const saved = process.env.S1000D_CSDB_DIR;
  if (Array.isArray(csdbDirs)) process.env.S1000D_CSDB_DIR = (csdbDirs as string[]).join(delimiter);
  let res;
  try {
    res = await client.callTool({ name, arguments: rest });
  } finally {
    if (Array.isArray(csdbDirs)) {
      if (saved === undefined) delete process.env.S1000D_CSDB_DIR;
      else process.env.S1000D_CSDB_DIR = saved;
    }
  }
  const text =
    (res.content as { type: string; text: string }[]).find((c) => c.type === 'text')?.text ?? '{}';
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    data = { error: text };
  }
  return { isError: res.isError === true, data: data as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** 自作の最小 XSD（S1000D のものではない）。note.xsd が common.xsd を import する */
const COMMON_XSD = `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:test:common" xmlns="urn:test:common">
  <xs:simpleType name="shortText"><xs:restriction base="xs:string"><xs:maxLength value="20"/></xs:restriction></xs:simpleType>
</xs:schema>`;
const NOTE_XSD = `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:c="urn:test:common">
  <xs:import namespace="urn:test:common" schemaLocation="common.xsd"/>
  <xs:element name="note"><xs:complexType><xs:sequence>
    <xs:element name="title" type="c:shortText"/><xs:element name="year" type="xs:gYear"/>
  </xs:sequence></xs:complexType></xs:element>
</xs:schema>`;
const BREX_XSD_STUB = `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:annotation id="version"><xs:documentation>Issue number: 7</xs:documentation></xs:annotation><xs:element name="dmodule"/></xs:schema>`;
const noteXml = (year: string) =>
  `<?xml version="1.0"?><note xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://example.test/S1000D_7/xml_schema_flat/note.xsd">\n<title>Hello</title>\n<year>${year}</year>\n</note>`;

beforeAll(async () => {
  delete process.env.S1000D_SPEC_DIR;
  delete process.env.S1000D_CSDB_DIR;
  // 開発機の ~/.config/s1000d-stack/config.json を読まないよう、存在しない場所に向ける
  process.env.S1000D_CONFIG = join(tmpdir(), 's1000d-no-such-config.json');
  // テストデータと一時フォルダーのファイルを、引数の path で読めるようにする（入力の置き場所）
  process.env.S1000D_INPUT_DIRS = [fixtures, tmpdir()].join(delimiter);
  specRoot = mkdtempSync(join(tmpdir(), 's1000d-verify-mcp-'));
  const flat = join(specRoot, 'schema package', 'xml_schema_flat');
  mkdirSync(flat, { recursive: true });
  writeFileSync(join(flat, 'brex.xsd'), BREX_XSD_STUB);
  writeFileSync(join(flat, 'common.xsd'), COMMON_XSD);
  writeFileSync(join(flat, 'note.xsd'), NOTE_XSD);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = buildServer();
  await server.connect(serverTransport);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientTransport);
});

afterAll(async () => {
  await client.close();
  disposeValidator();
  rmSync(specRoot, { recursive: true, force: true });
});

describe('server', () => {
  it('instructions で「しないこと」を宣言している', () => {
    const text = client.getInstructions() ?? '';
    expect(text).toContain('does NOT');
    expect(text).toContain('conformance');
    expect(text).toContain('S1000D_SPEC_DIR');
    expect(text).toContain('schema-not-found');
  });

  it('定義したツールがすべて登録されている', async () => {
    const listed = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(listed).toEqual(tools.map((t) => t.name).sort());
  });

  it('未知の引数は拒否される', async () => {
    const r = await call('list_schemas', { bogus: 1 });
    expect(r.isError).toBe(true);
  });
});

describe('S1000D_SPEC_DIR が無いとき', () => {
  it('verify_data_module は schema-not-found を返し、BREX は自作フィクスチャの連鎖で照合する', async () => {
    delete process.env.S1000D_SPEC_DIR;
    clearCaches();
    const r = await call('verify_data_module', { path: dm, csdbDirs: [fixtures] });
    expect(r.isError).toBe(false);
    const v = r.data.verification;
    expect(v.wellFormed).toBe(true);
    expect(v.target.schemaName).toBe('descript');
    expect(v.schema.state).toBe('schema-not-found');
    expect(v.schema.reason).toMatch(/no-schema-dir/);
    expect(v.brex.layers).toBe(2); // KENBAIKI → KBWORKS（自己参照で終端）
    expect(['passed', 'violations']).toContain(v.brex.state);
    expect(v.brex.unresolved).toEqual([]);
    // 連鎖が S1000D の既定 BREX に届いていないことを、項目と注記で知らせる（#34）
    expect(v.brex.defaultBrexReached).toBe(false);
    expect(v.brex.missingIssue).toBeUndefined();
    expect(r.data._notes.join(' ')).toContain('does not reach an S1000D default BREX');
    expect(v.references.state).toBe('unresolved'); // ICN のファイルはフィクスチャに無い
    expect(r.data.brex.layers).toHaveLength(2);
    expect(
      r.data.references.unresolved.some((u: { reason: string }) => u.reason === 'file-not-found'),
    ).toBe(true);
    expect(r.data._notes.join(' ')).toContain('S1000D_SPEC_DIR is not set');
  });

  it('skip で省いた工程は not-run', async () => {
    const r = await call('verify_data_module', {
      path: dm,
      skip: ['schema', 'brex', 'references'],
    });
    expect(r.data.verification.schema.state).toBe('not-run');
    expect(r.data.verification.brex.state).toBe('not-run');
    expect(r.data.verification.references.state).toBe('not-run');
    expect(r.data.brex).toBeUndefined();
  });

  it('list_schemas は未設定を案内する', async () => {
    const r = await call('list_schemas', {});
    expect(r.data.schemaDirs).toEqual([]);
    expect(r.data._notes.join(' ')).toContain('S1000D_SPEC_DIR is not set');
  });

  it('check_references は CSDB 無しだと no-csdb、CSDB ありだと解決する', async () => {
    const none = await call('check_references', { path: dm });
    expect(
      none.data.references.unresolved.every((u: { reason: string }) => u.reason === 'no-csdb'),
    ).toBe(true);
    const some = await call('check_references', {
      path: dm,
      csdbDirs: [fixtures],
      includeResolved: true,
    });
    expect(some.data.entityDeclarations).toHaveLength(1);
    expect(some.data.references.resolved.some((x: { kind: string }) => x.kind === 'dmRef')).toBe(
      true,
    ); // brexDmRef が解決
    expect(
      some.data.references.unresolved.map(
        (u: { kind: string; reason: string }) => `${u.kind}:${u.reason}`,
      ),
    ).toEqual(['icn:file-not-found']);
    expect(some.data.searched).toEqual([fixtures]);
  });

  it('仕様書への dmRef は、要約・詳細・counts のどの unresolved にも数えない', async () => {
    // 仕様書（モデル識別コード S1000D）の章を指す dmRef を 1 件足す。ほかの未解決は ICN の 1 件
    const xml = readFileSync(dm, 'utf8').replace(
      '<para>初期画面には',
      '<para>仕様書 <dmRef><dmRefIdent><dmCode modelIdentCode="S1000D" systemDiffCode="A" systemCode="00" subSystemCode="6" subSubSystemCode="0" assyCode="0000" disassyCode="00" disassyCodeVariant="B" infoCode="024" infoCodeVariant="B" itemLocationCode="D"/></dmRefIdent></dmRef>。</para><para>初期画面には',
    );
    const refs = await call('check_references', { xml, csdbDirs: [fixtures] });
    expect(refs.data.references.unresolvedCount).toBe(1);
    expect(refs.data.references.counts.dmRef.unresolved).toBe(0);
    expect(refs.data.references.specificationReferences.count).toBe(1);

    const fixes = await call('suggest_fixes', {
      xml,
      csdbDirs: [fixtures],
      skip: ['schema', 'brex'],
    });
    expect(fixes.data.verification.references).toMatchObject({
      state: 'unresolved',
      unresolvedCount: 1,
      specificationReferences: 1,
    });
    expect(fixes.data.omitted.specificationReferences).toBe(1);

    // ICN の宣言も外すと、残りは仕様書への参照だけなので resolved
    const onlySpec = xml.replace(/<graphic [^>]*\/>/g, '');
    const v = await call('verify_data_module', {
      xml: onlySpec,
      csdbDirs: [fixtures],
      skip: ['schema', 'brex'],
    });
    expect(v.data.verification.references).toMatchObject({
      state: 'resolved',
      unresolvedCount: 0,
      specificationReferences: 1,
    });
  });

  it('verify_csdb はフィクスチャの 3 件を検証し集計する', async () => {
    const r = await call('verify_csdb', { csdbDirs: [fixtures] });
    expect(r.isError).toBe(false);
    expect(r.data.page).toEqual({ offset: 0, returned: 3, total: 3 });
    expect(r.data.totals.verified).toBe(3);
    expect(r.data.totals.schemaNotFound).toBe(3);
    // フィクスチャの連鎖は、自作の BREX で終わる（#34）
    expect(r.data.totals.brexIssueMismatch).toBe(0);
    expect(r.data.totals.brexWithoutDefaultBrex).toBeGreaterThanOrEqual(1);
    expect(r.data._notes.join(' ')).toContain('does not reach an S1000D default BREX');
    expect(r.data.results.every((x: { verification?: unknown }) => x.verification)).toBe(true);
    const paged = await call('verify_csdb', { csdbDirs: [fixtures], limit: 2 });
    expect(paged.data.page.returned).toBe(2);
    expect(paged.data._notes.join(' ')).toContain('offset=2');
  });

  it('suggest_fixes は検証状態と修正提案を返す（ICN は拡張子違いのファイルを候補にする）', async () => {
    const r = await call('suggest_fixes', { path: dm, csdbDirs: [fixtures] });
    expect(r.isError).toBe(false);
    expect(r.data.verification.target.schemaName).toBe('descript');
    expect(r.data.fixCount).toBe(r.data.fixes.length);
    const icn = r.data.fixes.find((f: { kind: string; problem: string }) =>
      f.problem.includes('declared for'),
    );
    expect(icn).toMatchObject({ kind: 'reference', source: 'CsdbIndex and DOCTYPE' });
    expect(['exact', 'several', 'none']).toContain(icn.confidence);
    expect(r.data.byConfidence.exact + r.data.byConfidence.several + r.data.byConfidence.none).toBe(
      r.data.fixCount,
    );
    expect(r.data.applicability).toEqual({ checked: false });
    expect(r.data._notes.join(' ')).toContain('Choose only among the candidates');
  });

  it('suggest_fixes は BREX の値の違反にルールの許可値と説明文を付ける', async () => {
    const xml = readFileSync(dm, 'utf8').replace(/countryIsoCode="JP"/, 'countryIsoCode="US"');
    const r = await call('suggest_fixes', { xml, csdbDirs: [fixtures], skip: ['references'] });
    // 上位の BREX（KBWORKS）の国コードのルール
    const value = r.data.fixes.find(
      (f: { kind: string; source: string }) =>
        f.kind === 'brex-value' && f.source.startsWith('BREX KBWORKS-'),
    );
    expect(value).toBeDefined();
    expect(value.candidates[0]).toMatchObject({ action: 'replace', value: 'JP' });
    expect(value.candidates[0].description).not.toBe('a value allowed by the BREX rule');
  });

  it('suggest_fixes に product を渡すと、値の足りない適用性を報告する（ACT が無ければ候補なし）', async () => {
    const xml = readFileSync(dm, 'utf8').replace(
      /<applic>[\s\S]*?<\/applic>/,
      '<applic><displayText><simplePara>MV-50</simplePara></displayText><assert applicPropertyIdent="model" applicPropertyType="prodattr" applicPropertyValues="MV-50"/></applic>',
    );
    const r = await call('suggest_fixes', {
      xml,
      skip: ['brex', 'references'],
      product: { attributes: {}, conditions: {} },
    });
    expect(r.data.applicability.checked).toBe(true);
    expect(r.data.applicability.undetermined).toBe(1);
    const a = r.data.fixes.find((f: { kind: string }) => f.kind === 'applicability');
    expect(a).toMatchObject({ confidence: 'none', candidates: [] });
    expect(a.note).toContain('ask');
  });

  it('reconcile_dml は DML の行を CSDB と照合し、無い行と版違いの行だけを返す', async () => {
    const r = await call('reconcile_dml', {
      path: join(fixtures, 'DML-KENBAIKI-K0001-S-2026-00001_001-00.XML'),
      csdbDirs: [fixtures],
    });
    expect(r.isError).toBe(false);
    expect(r.data.listCount).toBe(1);
    const dml = r.data.lists[0];
    expect(dml.kind).toBe('dml');
    expect(dml.dmlCode).toBe('KENBAIKI-K0001-S-2026-00001');
    expect(dml.issueDate).toBe('2026-10-28');
    expect(dml.brexDmRef).toBe('KENBAIKI-A-00-00-00-00A-022A-D');
    expect(dml.entryCount).toBe(3);
    expect(dml.counts).toEqual({ found: 1, 'issue-mismatch': 1, 'not-found': 1, 'not-checked': 0 });
    // 既定では found は省く
    expect(dml.entries.map((e: { state: string }) => e.state)).toEqual([
      'issue-mismatch',
      'not-found',
    ]);
    expect(dml.entries[0].target).toBe('KENBAIKI-A-00-00-00-00A-022A-D');
    expect(dml.entries[0].listedIssueInfo).toEqual({ issueNumber: '002', inWork: '00' });
    expect(dml.entries[0].foundIssueInfo).toEqual({ issueNumber: '001', inWork: '00' });
    expect(dml.entries[1].dmlEntryType).toBe('n');
    // KBWORKS の BREX は別のモデルなので notListed に出ない
    expect(dml.notListedCount).toBe(0);
    const all = await call('reconcile_dml', {
      path: join(fixtures, 'DML-KENBAIKI-K0001-S-2026-00001_001-00.XML'),
      csdbDirs: [fixtures],
      includeFound: true,
    });
    expect(all.data.lists[0].entries).toHaveLength(3);
    expect(all.data.lists[0].entries[0].title).toBe('指定席券売機 - 説明');
  });
  it('reconcile_dml の notListed の行には、そのファイルの版（issueInfo）が付く（Grok Build の所見 F-11）', async () => {
    // DML に載っていない DM を 1 つ持つフォルダーを、CSDB に足す
    const extra = mkdtempSync(join(tmpdir(), 'verify-notlisted-'));
    try {
      copyFileSync(
        join(fixtures, 'DMC-KENBAIKI-A-10-20-00-00A-040A-D_002-01_JA-JP.XML'),
        join(extra, 'DMC-KENBAIKI-A-10-20-00-00A-520A-A_003-02_JA-JP.XML'),
      );
      const r = await call('reconcile_dml', {
        path: join(fixtures, 'DML-KENBAIKI-K0001-S-2026-00001_001-00.XML'),
        csdbDirs: [fixtures, extra],
      });
      const dml = r.data.lists[0];
      expect(dml.notListedCount).toBe(1);
      expect(dml.notListed[0].fileName).toBe('DMC-KENBAIKI-A-10-20-00-00A-520A-A_003-02_JA-JP.XML');
      expect(dml.notListed[0].issueInfo).toEqual({ issueNumber: '003', inWork: '02' });
    } finally {
      rmSync(extra, { recursive: true, force: true });
    }
  });
  it('reconcile_dml は DDN も受け取り、省略時は CSDB の DML・DDN をすべて照合する', async () => {
    const ddn = await call('reconcile_dml', {
      path: join(fixtures, 'DDN-KENBAIKI-K0001-K0002-2026-00001.XML'),
      csdbDirs: [fixtures],
    });
    expect(ddn.isError).toBe(false);
    const d = ddn.data.lists[0];
    expect(d.kind).toBe('ddn');
    expect(d.ddnCode).toBe('KENBAIKI-K0001-K0002-2026-00001');
    expect(d.itemCount).toBe(4);
    expect(d.counts).toEqual({ found: 2, 'issue-mismatch': 1, 'not-found': 1, 'not-checked': 0 });
    expect(d.items.map((i: { state: string; fileName: string }) => [i.state, i.fileName])).toEqual([
      ['issue-mismatch', 'DMC-KENBAIKI-A-00-00-00-00A-022A-D_002-00_JA-JP.XML'],
      ['not-found', 'readme.txt'],
    ]);
    const both = await call('reconcile_dml', { csdbDirs: [fixtures] });
    expect(both.isError).toBe(false);
    expect(both.data.listCount).toBe(2);
    expect(both.data.lists.map((l: { kind: string }) => l.kind).sort()).toEqual(['ddn', 'dml']);
    const notDml = await call('reconcile_dml', { path: dm, csdbDirs: [fixtures] });
    expect(notDml.isError).toBe(false);
    expect(notDml.data.error).toMatchObject({ code: 'input-error', path: '/path' });
    expect(notDml.data.error.detail).toMatch(/Not a DML or DDN/);
  });
  it('CSDB も指定も無い verify_csdb は no-csdb（isError ではなく、writer と同じ形）', async () => {
    const r = await call('verify_csdb', {});
    expect(r.isError).toBe(false);
    expect(r.data.error).toMatchObject({ code: 'no-csdb', path: '/' });
    expect(r.data.error.detail).toContain('S1000D_CSDB_DIR');
  });

  it('無いファイルは file-not-found（#3）', async () => {
    const missing = join(fixtures, 'DMC-NO-SUCH-A-00-00-00-00A-040A-D_001-00_EN-US.XML');
    const r = await call('verify_data_module', { path: missing });
    expect(r.isError).toBe(false);
    expect(r.data.error).toEqual({
      code: 'file-not-found',
      path: '/path',
      detail: `File not found: ${missing}`,
    });
    const none = await call('validate_schema', {});
    expect(none.data.error).toMatchObject({ code: 'input-error', path: '/path' });
  });

  it('S1000D_CSDB_DIR が存在しないフォルダーだけなら no-csdb になり、詳細にそのフォルダーを書く（#4）', async () => {
    const nowhere = join(tmpdir(), 's1000d-verify-mcp-no-such-csdb');
    const r = await call('verify_csdb', { csdbDirs: [nowhere] });
    expect(r.data.error.code).toBe('no-csdb');
    expect(r.data.error.detail).toContain(nowhere);
  });
});

describe('S1000D_SPEC_DIR に自作の xml_schema_flat/ があるとき', () => {
  beforeAll(() => {
    process.env.S1000D_SPEC_DIR = specRoot;
    clearCaches();
  });
  afterAll(() => {
    delete process.env.S1000D_SPEC_DIR;
    clearCaches();
  });

  it('list_schemas が見つけた XSD と版を返す', async () => {
    const r = await call('list_schemas', {});
    expect(r.data.schemaDirs).toHaveLength(1);
    expect(r.data.schemaDirs[0]).toMatchObject({
      issue: '7',
      xsdCount: 3,
      schemaNames: ['brex', 'common', 'note'],
    });
  });

  it('validate_schema が valid / invalid を行番号付きで返す', async () => {
    const ok = await call('validate_schema', { xml: noteXml('2026') });
    expect(ok.data.schema.state).toBe('valid');
    expect(ok.data.schema.validator).toMatch(/^libxml2-wasm/);
    const bad = await call('validate_schema', { xml: noteXml('abcd') });
    expect(bad.data.schema.state).toBe('invalid');
    expect(bad.data.schema.errorCount).toBe(1);
    expect(bad.data.schema.errors[0].line).toBe(3);
    const broken = await call('validate_schema', { xml: '<note><title>' });
    expect(broken.data.wellFormed).toBe(false);
    expect(broken.data.schema.state).toBe('not-run');
  });

  it('文書の版と違う版の XSD しか無いと、検証せずに schema-not-found と足りない版、入手までの操作を返す（#33）', async () => {
    // 置いてある XSD は Issue 7 だけ。文書は Issue 4.2
    const xml42 = noteXml('2026').replace('S1000D_7/', 'S1000D_4-2/');
    const r = await call('validate_schema', { xml: xml42 });
    expect(r.isError).toBe(false);
    expect(r.data.target.issue).toBe('4.2');
    expect(r.data.schema.state).toBe('schema-not-found');
    expect(r.data.schema.reason).toMatch(/^issue-mismatch/);
    expect(r.data.schema.missingIssue).toEqual({ needed: '4.2', found: ['7'] });
    expect(r.data.schema.locate).toMatchObject({
      reason: 'issue-mismatch',
      missingIssue: { needed: '4.2', found: ['7'] },
    });
    expect(r.data.schema.xsdPath).toBeUndefined();
    const note = (r.data._notes as string[]).find((n) => n.includes('NOT run'));
    expect(note).toContain('Issue 4.2');
    expect(note).toContain('https://users.s1000d.org/');
    expect(note).toContain('list_schemas');
    expect(note).toContain(`S1000D_SPEC_DIR=${specRoot}`);
    // verify_data_module も同じ値と注記を返す
    const v = await call('verify_data_module', { xml: xml42, skip: ['brex', 'references'] });
    expect(v.data.verification.schema.state).toBe('schema-not-found');
    expect(v.data.verification.schema.missingIssue).toEqual({ needed: '4.2', found: ['7'] });
    expect(v.data.schema.locate.missingIssue).toEqual({ needed: '4.2', found: ['7'] });
    expect((v.data._notes as string[]).some((n) => n.includes('NOT run'))).toBe(true);
    // suggest_fixes も、検証していないことを同じ形で返す
    const f = await call('suggest_fixes', { xml: xml42, skip: ['brex', 'references'] });
    expect(f.data.verification.schema.missingIssue).toEqual({ needed: '4.2', found: ['7'] });
    expect((f.data._notes as string[]).some((n) => n.includes('NOT run'))).toBe(true);
  });

  it('validate_schema に issue を渡して別の版の XSD で検証したら、そのことを _notes に書く（#33）', async () => {
    const xml42 = noteXml('2026').replace('S1000D_7/', 'S1000D_4-2/');
    const r = await call('validate_schema', { xml: xml42, issue: '7' });
    expect(r.data.target.issue).toBe('4.2');
    expect(r.data.schema.state).toBe('valid');
    expect(r.data.schema.issue).toBe('7');
    const note = (r.data._notes as string[]).find((n) => n.includes('because "issue" was passed'));
    expect(note).toContain('Issue 4.2');
    expect(note).toContain('Issue 7');
  });

  it('文書の版が読めないときは、1 つだけある XSD で検証し、版を比べていないことを返す（#33）', async () => {
    const noIssue = noteXml('2026').replace(
      'http://example.test/S1000D_7/xml_schema_flat/note.xsd',
      'note.xsd',
    );
    const r = await call('validate_schema', { xml: noIssue });
    expect(r.data.schema.state).toBe('valid');
    expect(r.data.schema.issueNotCompared).toBe('document');
    expect((r.data._notes as string[]).some((n) => n.includes('were not compared'))).toBe(true);
    // 版を比べられたときは付かない
    const ok = await call('validate_schema', { xml: noteXml('2026') });
    expect(ok.data.schema.issueNotCompared).toBeUndefined();
    expect((ok.data._notes as string[]).some((n) => n.includes('were not compared'))).toBe(false);
  });

  it('XSD の無い種類（descript）は xsd-not-found', async () => {
    const r = await call('verify_data_module', { path: dm, skip: ['brex', 'references'] });
    expect(r.data.verification.schema.state).toBe('schema-not-found');
    expect(r.data.schema.locate.reason).toBe('xsd-not-found');
  });

  it('suggest_fixes は XSD 違反に XSD の定義から候補や注記を付ける', async () => {
    const r = await call('suggest_fixes', { xml: noteXml('abcd'), skip: ['brex', 'references'] });
    expect(r.data.verification.schema.state).toBe('invalid');
    const f = r.data.fixes.find((x: { kind: string }) => x.kind === 'schema');
    expect(f.location.line).toBe(3);
    expect(f.problem).toContain("'abcd'");
  });

  it('XML 文字列が大きすぎると input-error', async () => {
    const r = await call('validate_schema', { xml: 'x'.repeat(5 * 1024 * 1024 + 1) });
    expect(r.isError).toBe(false);
    expect(r.data.error).toMatchObject({ code: 'input-error', path: '/xml' });
  });
});

describe('設定ファイル（~/.config/s1000d-stack/config.json の代わり）', () => {
  let configPath: string;
  beforeAll(() => {
    configPath = join(specRoot, 'config.json');
    writeFileSync(configPath, JSON.stringify({ specDir: specRoot, csdbDirs: [fixtures] }));
    process.env.S1000D_CONFIG = configPath;
    clearCaches();
  });
  afterAll(() => {
    process.env.S1000D_CONFIG = join(tmpdir(), 's1000d-no-such-config.json');
    delete process.env.S1000D_SPEC_DIR;
    clearCaches();
  });

  it('S1000D_SPEC_DIR が無ければ設定ファイルの specDir と csdbDirs を使う', async () => {
    delete process.env.S1000D_SPEC_DIR;
    const r = await call('list_schemas', {});
    expect(r.data.specDir).toBe(specRoot);
    expect(r.data.schemaDirs).toHaveLength(1);
    const refs = await call('check_references', { path: dm });
    expect(refs.data.searched).toEqual([fixtures]);
  });

  it('S1000D_CSDB_DIR は設定ファイルの csdbDirs より優先し、存在しないフォルダーは _notes で知らせる（#4。引数の csdbDirs は廃止）', async () => {
    delete process.env.S1000D_SPEC_DIR;
    clearCaches();
    const other = mkdtempSync(join(tmpdir(), 's1000d-verify-mcp-other-'));
    const nowhere = join(tmpdir(), 's1000d-verify-mcp-no-such-csdb');
    const refs = await call('check_references', { path: dm, csdbDirs: [other, nowhere] });
    expect(refs.data.searched).toEqual([other]);
    const notes = refs.data._notes.join(' ');
    expect(notes).toContain(nowhere);
    expect(notes).toContain('S1000D_CSDB_DIR / the config file');
    const csdb = await call('verify_csdb', { csdbDirs: [other] });
    expect(csdb.data.searched ?? [other]).not.toContain(fixtures);
    expect(csdb.data.page.total).toBe(0);
  });

  it('置き換えられずに渡った ${S1000D_SPEC_DIR} は使わず、設定ファイルに戻って注記する', async () => {
    process.env.S1000D_SPEC_DIR = '${S1000D_SPEC_DIR}';
    clearCaches();
    const r = await call('list_schemas', {});
    expect(r.data.specDir).toBe(specRoot);
    expect(r.data._notes.join(' ')).toContain('unexpanded');
  });
});

describe('版（Issue）が混ざった CSDB（段階 2.5 の作業 8）', () => {
  // Issue 4.2 の XSD は手元に無いので、自作の xml_schema_flat/ を 2 版分置いて確かめる。
  // 4.2 側の note.xsd は year を文字列にしてあり、同じ文書でも版によって判定が変わる
  let root: string;
  let csdb: string;
  const NOTE_XSD_42 = NOTE_XSD.replace('type="xs:gYear"', 'type="xs:string"');
  const BREX_42 = BREX_XSD_STUB.replace('Issue number: 7', 'Issue number: 4.2');
  const noteFor = (issuePath: string, year: string) =>
    `<?xml version="1.0"?><note xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://example.test/${issuePath}/xml_schema_flat/note.xsd">\n<title>Hello</title>\n<year>${year}</year>\n</note>`;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 's1000d-verify-mcp-mixed-'));
    const flat7 = join(root, 'issue-7', 'xml_schema_flat');
    const flat42 = join(root, 'issue-4-2', 'xml_schema_flat');
    mkdirSync(flat7, { recursive: true });
    mkdirSync(flat42, { recursive: true });
    writeFileSync(join(flat7, 'brex.xsd'), BREX_XSD_STUB);
    writeFileSync(join(flat7, 'common.xsd'), COMMON_XSD);
    writeFileSync(join(flat7, 'note.xsd'), NOTE_XSD);
    writeFileSync(join(flat42, 'brex.xsd'), BREX_42);
    writeFileSync(join(flat42, 'common.xsd'), COMMON_XSD);
    writeFileSync(join(flat42, 'note.xsd'), NOTE_XSD_42);
    csdb = join(root, 'csdb');
    mkdirSync(csdb);
    writeFileSync(
      join(csdb, 'DMC-MIX-A-00-00-00-00A-040A-D_001-00_EN-US.XML'),
      noteFor('S1000D_7', 'abcd'),
    );
    writeFileSync(
      join(csdb, 'DMC-MIX-A-00-00-00-00A-040A-D_002-00_EN-US.XML'),
      noteFor('S1000D_4-2', 'abcd'),
    );
    writeFileSync(
      join(csdb, 'DMC-MIX-A-00-00-00-00A-041A-D_001-00_EN-US.XML'),
      noteFor('S1000D_5', '2026'),
    );
    process.env.S1000D_SPEC_DIR = root;
    clearCaches();
  });
  afterAll(() => {
    delete process.env.S1000D_SPEC_DIR;
    clearCaches();
    rmSync(root, { recursive: true, force: true });
  });

  it('list_schemas は 2 版の xml_schema_flat/ を版付きで返す', async () => {
    const r = await call('list_schemas', {});
    expect(r.data.schemaDirs.map((d: { issue: string }) => d.issue).sort()).toEqual(['4.2', '7']);
  });

  it('verify_csdb は DM ごとに schemaLocation の版に合う XSD を選ぶ。どの版にも合わなければ issue-mismatch', async () => {
    const r = await call('verify_csdb', { csdbDirs: [csdb], skip: ['brex', 'references'] });
    expect(r.isError).toBe(false);
    expect(r.data.totals.verified).toBe(3);
    const byPath = Object.fromEntries(
      r.data.results.map(
        (x: {
          path: string;
          verification: { target: { issue: string }; schema: { state: string; reason?: string } };
        }) => [x.path.split('/').pop(), x.verification],
      ),
    );
    const v7 = byPath['DMC-MIX-A-00-00-00-00A-040A-D_001-00_EN-US.XML'];
    const v42 = byPath['DMC-MIX-A-00-00-00-00A-040A-D_002-00_EN-US.XML'];
    const v5 = byPath['DMC-MIX-A-00-00-00-00A-041A-D_001-00_EN-US.XML'];
    // 同じ本文でも、Issue 7 の XSD（gYear）では invalid、Issue 4.2 の XSD（string）では valid
    expect(v7.target.issue).toBe('7');
    expect(v7.schema.state).toBe('invalid');
    expect(v42.target.issue).toBe('4.2');
    expect(v42.schema.state).toBe('valid');
    // Issue 5 の XSD は無い: 他の版の XSD で代用せず schema-not-found（issue-mismatch）
    expect(v5.target.issue).toBe('5');
    expect(v5.schema.state).toBe('schema-not-found');
    expect(v5.schema.reason).toMatch(/^issue-mismatch/);
    expect(r.data.totals.schemaValid).toBe(1);
    expect(r.data.totals.schemaInvalid).toBe(1);
    expect(r.data.totals.schemaNotFound).toBe(1);
    // 足りない版と、その版の文書の数（#33）
    expect(v5.schema.missingIssue.needed).toBe('5');
    expect([...v5.schema.missingIssue.found].sort()).toEqual(['4.2', '7']);
    expect(r.data.totals.schemaIssueMismatch).toBe(1);
    expect(r.data.missingSchemaIssues).toEqual([{ needed: '5', objects: 1 }]);
    const note = (r.data._notes as string[]).find((n) => n.includes('NOT run'));
    expect(note).toContain('Issue 5: 1 object(s)');
    expect(note).toContain('https://users.s1000d.org/');
  });
});

describe('起動後に増えたファイル', () => {
  it('索引を作った後に DM を足すと、次の呼び出しから verify_csdb に見える', async () => {
    delete process.env.S1000D_SPEC_DIR;
    clearCaches();
    const csdb = mkdtempSync(join(tmpdir(), 's1000d-verify-mcp-fresh-'));
    try {
      for (const f of readdirSync(fixtures)) copyFileSync(join(fixtures, f), join(csdb, f));
      const before = await call('verify_csdb', { csdbDirs: [csdb], skip: ['brex', 'references'] });
      expect(before.data.totals.verified).toBe(3);

      // サーバーを動かしたまま、別のプロセス（writer など）が DM を書いた状況
      const added = 'DMC-KENBAIKI-A-10-20-00-00A-040A-D_003-00_JA-JP.XML';
      copyFileSync(dm, join(csdb, added));
      const after = await call('verify_csdb', { csdbDirs: [csdb], skip: ['brex', 'references'] });
      expect(after.data.totals.verified).toBe(4);
      expect(after.data.results.map((x: { path: string }) => x.path.split('/').pop())).toContain(
        added,
      );
    } finally {
      rmSync(csdb, { recursive: true, force: true });
      clearCaches();
    }
  });
});

describe('同じ版で中身の違う XSD のフォルダーがあるとき', () => {
  let spec: string;
  const put = (dir: string, note: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'brex.xsd'), BREX_XSD_STUB);
    writeFileSync(join(dir, 'common.xsd'), COMMON_XSD);
    writeFileSync(join(dir, 'note.xsd'), note);
  };
  const saved = { spec: process.env.S1000D_SPEC_DIR, schema: process.env.S1000D_SCHEMA_DIR };
  beforeAll(() => {
    spec = mkdtempSync(join(tmpdir(), 's1000d-verify-mcp-dirs-'));
    put(join(spec, 'a-package', 'xml_schema_flat'), NOTE_XSD);
    // 中身が同じ写し
    put(join(spec, 'b-copy', 'xml_schema_flat'), NOTE_XSD);
    // 同じ版で中身が違う（year を文字列として受ける）
    put(join(spec, 'c-patch', 'xml_schema_flat'), NOTE_XSD.replace('xs:gYear', 'xs:string'));
  });
  afterAll(() => {
    rmSync(spec, { recursive: true, force: true });
    if (saved.spec === undefined) delete process.env.S1000D_SPEC_DIR;
    else process.env.S1000D_SPEC_DIR = saved.spec;
    if (saved.schema === undefined) delete process.env.S1000D_SCHEMA_DIR;
    else process.env.S1000D_SCHEMA_DIR = saved.schema;
  });

  it('指定が無ければ名前の順の先頭を使い、ほかにあることを _notes で知らせる。写しは 1 つにまとめる', async () => {
    process.env.S1000D_SPEC_DIR = spec;
    delete process.env.S1000D_SCHEMA_DIR;
    const list = await call('list_schemas', {});
    expect(list.data.schemaDirs.map((d: { dir: string }) => d.dir)).toEqual([
      join(spec, 'a-package', 'xml_schema_flat'),
      join(spec, 'c-patch', 'xml_schema_flat'),
    ]);
    expect(list.data.schemaDirs[0].alsoAt).toEqual([join(spec, 'b-copy', 'xml_schema_flat')]);
    const r = await call('validate_schema', { xml: noteXml('abcd') });
    expect(r.data.schema.state).toBe('invalid');
    const note = r.data._notes.find((n: string) => n.startsWith('XSD: 1 other folder'));
    expect(note).toContain(join(spec, 'c-patch', 'xml_schema_flat'));
    expect(note).toContain('first by name; not chosen by the user');
  });

  it('S1000D_SCHEMA_DIR で選んだフォルダーの XSD を使う（親のフォルダーを挙げてもよい）', async () => {
    process.env.S1000D_SPEC_DIR = spec;
    process.env.S1000D_SCHEMA_DIR = join(spec, 'c-patch');
    const list = await call('list_schemas', {});
    expect(list.data.schemaDirs[0]).toMatchObject({
      dir: join(spec, 'c-patch', 'xml_schema_flat'),
      preferred: true,
    });
    const r = await call('validate_schema', { xml: noteXml('abcd') });
    expect(r.data.schema.state).toBe('valid');
    const note = r.data._notes.find((n: string) => n.startsWith('XSD: 1 other folder'));
    expect(note).toContain('chosen by S1000D_SCHEMA_DIR');
  });
});

describe('brexDmRef が指す発行番号（shuji-bonji/s1000d-stack#37）', () => {
  const brexCode = `<dmCode modelIdentCode="TESTPRJ" systemDiffCode="A" systemCode="00" subSystemCode="0" subSubSystemCode="0" assyCode="00" disassyCode="00" disassyCodeVariant="A" infoCode="022" infoCodeVariant="A" itemLocationCode="D"/>`;
  const BREX = 'TESTPRJ-A-00-00-00-00A-022A-D';
  const issueXml = (issue?: string) =>
    issue
      ? `<issueInfo issueNumber="${issue.split('-')[0]}" inWork="${issue.split('-')[1]}"/>`
      : '';
  /** 自作の最小の BREX（自分自身を参照する）。`forbidTitle` のときは dmTitle を禁じるので、どの文書も違反になる */
  const brexXml = (issue: string, forbidTitle: boolean) => `<?xml version="1.0" encoding="UTF-8"?>
<dmodule xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.s1000d.org/S1000D_7/xml_schema_flat/brex.xsd">
  <identAndStatusSection>
    <dmAddress><dmIdent>${brexCode}<language languageIsoCode="en" countryIsoCode="US"/>${issueXml(issue)}</dmIdent>
      <dmAddressItems><issueDate year="2026" month="12" day="02"/><dmTitle><techName>Test</techName><infoName>Business rules</infoName></dmTitle></dmAddressItems></dmAddress>
    <dmStatus issueType="new"><security securityClassification="01"/>
      <brexDmRef><dmRef><dmRefIdent>${brexCode}</dmRefIdent></dmRef></brexDmRef>
    </dmStatus>
  </identAndStatusSection>
  <content><brex><contextRules><structureObjectRuleGroup><structureObjectRule>
    <brDecisionRef brDecisionIdentNumber="TEST-00001"/><objectPath allowedObjectFlag="${forbidTitle ? '0' : '2'}">//dmTitle</objectPath><objectUse>title</objectUse>
  </structureObjectRule></structureObjectRuleGroup></contextRules></brex></content>
</dmodule>`;
  /** BREX を、発行番号 `brexIssue`（省くと発行番号なし）で参照する最小の文書 */
  const docXml = (brexIssue?: string) => `<?xml version="1.0" encoding="UTF-8"?>
<dmodule xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.s1000d.org/S1000D_7/xml_schema_flat/descript.xsd">
  <identAndStatusSection>
    <dmAddress><dmIdent><dmCode modelIdentCode="TESTPRJ" systemDiffCode="A" systemCode="10" subSystemCode="2" subSubSystemCode="0" assyCode="00" disassyCode="00" disassyCodeVariant="A" infoCode="040" infoCodeVariant="A" itemLocationCode="D"/><language languageIsoCode="en" countryIsoCode="US"/><issueInfo issueNumber="001" inWork="00"/></dmIdent>
      <dmAddressItems><issueDate year="2026" month="12" day="02"/><dmTitle><techName>T</techName></dmTitle></dmAddressItems></dmAddress>
    <dmStatus issueType="new"><security securityClassification="01"/>
      <brexDmRef><dmRef><dmRefIdent>${brexCode}${issueXml(brexIssue)}</dmRefIdent></dmRef></brexDmRef>
    </dmStatus>
  </identAndStatusSection>
  <content><description><para>x</para></description></content>
</dmodule>`;

  let csdb: string;
  beforeAll(() => {
    csdb = mkdtempSync(join(tmpdir(), 's1000d-verify-mcp-brexissue-'));
    // 001-00 は何も禁じない。002-00 は dmTitle を禁じる
    writeFileSync(join(csdb, `DMC-${BREX}_001-00_EN-US.XML`), brexXml('001-00', false));
    writeFileSync(join(csdb, `DMC-${BREX}_002-00_EN-US.XML`), brexXml('002-00', true));
    writeFileSync(
      join(csdb, 'DMC-TESTPRJ-A-10-20-00-00A-040A-D_001-00_EN-US.XML'),
      docXml('001-00'),
    );
  });
  afterAll(() => rmSync(csdb, { recursive: true, force: true }));
  const skip = ['schema', 'references'];

  it('verify_data_module は、指した版の BREX で照合し、layerIssues と注記を返す', async () => {
    const named = await call('verify_data_module', {
      xml: docXml('001-00'),
      csdbDirs: [csdb],
      skip,
    });
    expect(named.data.verification.brex.state).toBe('passed');
    expect(named.data.verification.brex.layerIssues).toEqual([
      { brex: BREX, requested: '001-00', used: '001-00', newerIssue: '002-00' },
    ]);
    expect(named.data._notes.join(' ')).toContain('A newer issue (002-00)');
    // 同じ呼び出しの中で、版を指さない参照と混ざっても、それぞれの版で照合する
    const latest = await call('verify_data_module', { xml: docXml(), csdbDirs: [csdb], skip });
    expect(latest.data.verification.brex.state).toBe('violations');
    expect(latest.data.verification.brex.layerIssues).toEqual([{ brex: BREX, used: '002-00' }]);
    const missing = await call('verify_data_module', {
      xml: docXml('007-00'),
      csdbDirs: [csdb],
      skip,
    });
    expect(missing.data.verification.brex.layerIssues[0]).toMatchObject({
      requested: '007-00',
      used: '002-00',
      requestedNotFound: true,
    });
    expect(missing.data._notes.join(' ')).toContain('names issue 007-00');
  });

  it('verify_csdb は、当てはまる文書の数を totals と注記で返す', async () => {
    const r = await call('verify_csdb', { csdbDirs: [csdb], skip });
    expect(r.data.totals).toMatchObject({
      brexNewerIssueAvailable: 1,
      brexRequestedIssueNotFound: 0,
      brexInWork: 0,
    });
    expect(r.data._notes.join(' ')).toContain('totals.brexNewerIssueAvailable');
  });
});

describe('target に、DM 以外の文書の識別が入る（#41）', () => {
  const dmlPath = join(fixtures, 'DML-KENBAIKI-K0001-S-2026-00001_001-00.XML');
  const ddnPath = join(fixtures, 'DDN-KENBAIKI-K0001-K0002-2026-00001.XML');
  const dmlCode = {
    modelIdentCode: 'KENBAIKI',
    senderIdent: 'K0001',
    dmlType: 's',
    yearOfDataIssue: '2026',
    seqNumber: '00001',
  };

  it('verify_data_module: XML を文字列で渡しても、verification.target と brex.target にコードと発行番号が入る', async () => {
    const r = await call('verify_data_module', {
      xml: readFileSync(dmlPath, 'utf8'),
      csdbDirs: [fixtures],
      skip: ['schema', 'references'],
    });
    expect(r.data.verification.target).toMatchObject({
      dmlCode,
      issueInfo: { issueNumber: '001', inWork: '00' },
      schemaName: 'dml',
    });
    expect(r.data.verification.target.path).toBeUndefined();
    expect(r.data.brex.target).toMatchObject({
      dmlCode,
      issueInfo: { issueNumber: '001', inWork: '00' },
    });
  });

  it('check_references: target は verify_data_module と同じ識別を返す（DDN は ddnCode、発行番号は無い）', async () => {
    const ddn = await call('check_references', { path: ddnPath });
    expect(ddn.data.target).toMatchObject({
      ddnCode: {
        modelIdentCode: 'KENBAIKI',
        senderIdent: 'K0001',
        receiverIdent: 'K0002',
        yearOfDataIssue: '2026',
        seqNumber: '00001',
      },
      schemaName: 'ddn',
      path: ddnPath,
    });
    expect('issueInfo' in ddn.data.target).toBe(false);
    const dml = await call('check_references', { path: dmlPath });
    expect(dml.data.target).toMatchObject({
      dmlCode,
      issueInfo: { issueNumber: '001', inWork: '00' },
    });
    // データモジュールでは dmCode と発行番号
    const d = await call('check_references', { path: dm });
    expect(d.data.target.dmCode.modelIdentCode).toBe('KENBAIKI');
    expect(d.data.target.issueInfo).toEqual({ issueNumber: '002', inWork: '01' });
  });
});
