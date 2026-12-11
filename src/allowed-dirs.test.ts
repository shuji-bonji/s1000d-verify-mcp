/**
 * 許可したフォルダー（S1000D_ALLOWED_DIRS）と、誤りの文にファイルの中身を入れないことを確かめる。
 * 一時フォルダーに「許可した場所」（A）と「外」（OUT）を作り、環境変数を切り替えてツールを呼ぶ。
 */
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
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
  delete process.env.S1000D_ALLOWED_DIRS;
  process.env.S1000D_CONFIG = join(tmpdir(), 's1000d-no-config.json');
  root = mkdtempSync(join(tmpdir(), 's1000d-allowed-'));
  A = mkdtempSync(join(root, 'a-'));
  OUT = mkdtempSync(join(root, 'out-'));
  writeFileSync(join(OUT, 'secret.txt'), `${SECRET}=value <x attr\n& ${SECRET}_TAIL\n`);
  const server = buildServer();
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  client = new Client({ name: 'allowed-dirs-test', version: '0.0.0' });
  await client.connect(ct);
});
afterEach(() => {
  delete process.env.S1000D_ALLOWED_DIRS;
});
afterAll(async () => {
  await client.close();
  rmSync(root, { recursive: true, force: true });
});

/** 許可した場所を A にする */
const restrict = () => {
  process.env.S1000D_ALLOWED_DIRS = A;
};

/** 外のパスを断った応答の形 */
function expectRefused(r: Awaited<ReturnType<typeof call>>, argument: string, given: string) {
  expect(r.isError).toBe(false);
  expect(r.data.error.code).toBe('outside-allowed-dirs');
  expect(r.data.error.reason).toBe('OUTSIDE_ALLOWED_DIRS');
  expect(r.data.error.path).toBe(`/${argument}`);
  expect(r.data.error.detail).toContain(given);
  expect(r.data.error.allowedDirs).toHaveLength(1);
  expect(r.text).not.toContain(SECRET);
}

/** fixtures の DM を、指定したフォルダーに写す */
const copyDm = (name: string, dir: string, from = join(fixtures, name)) => {
  const p = join(dir, name);
  copyFileSync(from, p);
  return p;
};
void existsSync;
void readFileSync;

const DM = 'DMC-KENBAIKI-A-10-20-00-00A-040A-D_002-01_JA-JP.XML';

describe('S1000D_ALLOWED_DIRS（verify）', () => {
  it('外の path を断る', async () => {
    restrict();
    const p = copyDm(DM, OUT);
    for (const name of [
      'verify_data_module',
      'validate_schema',
      'check_references',
      'suggest_fixes',
    ])
      expectRefused(await call(name, { path: p }), 'path', p);
  });

  it('外の reportPath には書かず、既存のファイルを変えない（検証も始めない）', async () => {
    restrict();
    const victim = join(OUT, 'victim.rc');
    writeFileSync(victim, 'ORIGINAL');
    copyDm(DM, A);
    expectRefused(
      await call('verify_csdb', { csdbDirs: [A], reportPath: victim }),
      'reportPath',
      victim,
    );
    expect(readFileSync(victim, 'utf8')).toBe('ORIGINAL');
  });

  it('中の reportPath には書く', async () => {
    restrict();
    copyDm(DM, A);
    const report = join(A, 'report.json');
    const r = await call('verify_csdb', { csdbDirs: [A], reportPath: report });
    expect(r.data.error).toBeUndefined();
    expect(existsSync(report)).toBe(true);
  });

  it('設定しないときは、今までどおり外にも書く', async () => {
    copyDm(DM, A);
    const report = join(OUT, 'report.json');
    const r = await call('verify_csdb', { csdbDirs: [A], reportPath: report });
    expect(r.data.error).toBeUndefined();
    expect(existsSync(report)).toBe(true);
  });
});

describe('XML でないファイルの中身を応答に入れない（設定によらない）', () => {
  it('validate_schema などの誤りの文に、< より前の文字列が入らない', async () => {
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
