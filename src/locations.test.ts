/**
 * 起動時に設定した場所（S1000D_CSDB_DIR・S1000D_INPUT_DIRS・S1000D_REPORT_DIR）と、誤りの文にファイルの中身を
 * 入れないことを確かめる。一時フォルダーに CSDB（C）・入力の置き場所（A）・レポートの出力先（R）・外（OUT）を作り、
 * 環境変数を切り替えてツールを呼ぶ。
 */
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { buildServer } from './server.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures');

let client: Client;
let root: string;
let A: string;
let C: string;
let R: string;
let OUT: string;

async function call(name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  const text =
    (res.content as { type: string; text: string }[]).find((c) => c.type === 'text')?.text ?? '{}';
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    data = { error: text };
  }
  return { isError: res.isError === true, text, data: data as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const SECRET = 'PROBE_SECRET_7f3a';

beforeAll(async () => {
  delete process.env.S1000D_SPEC_DIR;
  delete process.env.S1000D_CSDB_DIR;
  delete process.env.S1000D_INPUT_DIRS;
  delete process.env.S1000D_REPORT_DIR;
  delete process.env.S1000D_ALLOWED_DIRS;
  process.env.S1000D_CONFIG = join(tmpdir(), 's1000d-no-config.json');
  root = realpathSync(mkdtempSync(join(tmpdir(), 's1000d-locations-')));
  A = mkdtempSync(join(root, 'a-'));
  C = mkdtempSync(join(root, 'csdb-'));
  R = mkdtempSync(join(root, 'reports-'));
  OUT = mkdtempSync(join(root, 'out-'));
  writeFileSync(join(OUT, 'secret.txt'), `${SECRET}=value <x attr\n& ${SECRET}_TAIL\n`);
  const server = buildServer();
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  client = new Client({ name: 'locations-test', version: '0.0.0' });
  await client.connect(ct);
});
afterEach(() => {
  delete process.env.S1000D_CSDB_DIR;
  delete process.env.S1000D_INPUT_DIRS;
  delete process.env.S1000D_REPORT_DIR;
  delete process.env.S1000D_ALLOWED_DIRS;
});
afterAll(async () => {
  await client.close();
  rmSync(root, { recursive: true, force: true });
});

/** CSDB を C、入力の置き場所を A、レポートの出力先を R にする */
const configure = () => {
  process.env.S1000D_CSDB_DIR = C;
  process.env.S1000D_INPUT_DIRS = A;
  process.env.S1000D_REPORT_DIR = R;
};

/** 場所の検査で断った応答の形 */
function expectRefused(
  r: Awaited<ReturnType<typeof call>>,
  code: string,
  argument: string,
  given?: string,
) {
  expect(r.isError).toBe(false);
  expect(r.data.error.code).toBe(code);
  expect(r.data.error.path).toBe(`/${argument}`);
  if (given !== undefined) expect(r.data.error.detail).toContain(given);
  expect(r.text).not.toContain(SECRET);
}

/** fixtures の DM を、指定したフォルダーに写す */
const copyDm = (name: string, dir: string, from = join(fixtures, name)) => {
  const p = join(dir, name);
  copyFileSync(from, p);
  return p;
};

const DM = 'DMC-KENBAIKI-A-10-20-00-00A-040A-D_002-01_JA-JP.XML';
const TOOLS_WITH_PATH = [
  'verify_data_module',
  'validate_schema',
  'check_references',
  'suggest_fixes',
];

describe('起動時に設定した場所（verify）', () => {
  it('何も設定しないときは、path を伴う呼び出しを locations-not-set で断る', async () => {
    const p = copyDm(DM, OUT);
    for (const name of TOOLS_WITH_PATH)
      expectRefused(await call(name, { path: p }), 'locations-not-set', 'path');
  });

  it('外の path を断る', async () => {
    configure();
    const p = copyDm(DM, OUT);
    for (const name of TOOLS_WITH_PATH)
      expectRefused(await call(name, { path: p }), 'outside-locations', 'path', p);
  });

  it('入力の置き場所の path は、相対パスでも読む', async () => {
    configure();
    copyDm(DM, A);
    const r = await call('validate_schema', { path: DM });
    expect(r.data.error).toBeUndefined();
  });

  it('廃止した reportPath・csdbDirs は argument-removed で、既存のファイルを変えない（検証も始めない）', async () => {
    configure();
    const victim = join(OUT, 'victim.rc');
    writeFileSync(victim, 'ORIGINAL');
    copyDm(DM, C);
    expectRefused(
      await call('verify_csdb', { reportPath: victim }),
      'argument-removed',
      'reportPath',
    );
    expectRefused(await call('verify_csdb', { csdbDirs: [OUT] }), 'argument-removed', 'csdbDirs');
    expect(readFileSync(victim, 'utf8')).toBe('ORIGINAL');
  });

  it('reportFile は出力先の中に書き、サブフォルダーを作る。既存のファイルは overwrite のときだけ置き換える', async () => {
    configure();
    copyDm(DM, C);
    const r = await call('verify_csdb', { reportFile: '2026-12-12/report.json' });
    expect(r.data.error).toBeUndefined();
    const written = join(R, '2026-12-12', 'report.json');
    expect(r.data.reportPath).toBe(written);
    expect(existsSync(written)).toBe(true);
    const again = await call('verify_csdb', { reportFile: '2026-12-12/report.json' });
    expect(again.data.error.code).toBe('report-exists');
    const over = await call('verify_csdb', {
      reportFile: '2026-12-12/report.json',
      overwrite: true,
    });
    expect(over.data.error).toBeUndefined();
  });

  it('reportFile の形が違えば invalid-report-file、出力先が無ければ report-dir-not-set', async () => {
    configure();
    copyDm(DM, C);
    for (const v of ['../x.json', join(OUT, 'x.json'), 'x.rc'])
      expectRefused(
        await call('verify_csdb', { reportFile: v }),
        'invalid-report-file',
        'reportFile',
      );
    delete process.env.S1000D_REPORT_DIR;
    expectRefused(
      await call('verify_csdb', { reportFile: 'x.json' }),
      'report-dir-not-set',
      'reportFile',
    );
  });
});

describe('XML でないファイルの中身を応答に入れない', () => {
  it('validate_schema などの誤りの文に、< より前の文字列が入らない', async () => {
    process.env.S1000D_INPUT_DIRS = OUT;
    const p = join(OUT, 'secret.txt');
    for (const name of [
      'verify_data_module',
      'validate_schema',
      'suggest_fixes',
      'check_references',
    ]) {
      const r = await call(name, { path: p });
      expect(r.text).not.toContain(SECRET);
    }
  });
});
