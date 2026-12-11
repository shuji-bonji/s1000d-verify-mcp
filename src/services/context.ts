/**
 * 検証に使うもの（XSD の場所、検証器、CSDB の索引、BREX の解決器）をまとめて作る。
 *
 * - XSD の検証器（Libxml2SchemaValidator）はプロセスで 1 つ。XSD ごとのコンパイル結果を使い回す（D-15）
 * - `xml_schema_flat/` の探索結果と CSDB の索引は、フォルダーの組み合わせごとに覚える
 * - 探索そのものは s1000d-core が行う。ここは環境変数とツール引数の解釈だけ
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import {
  resolveReadPath,
  CsdbIndex,
  createDirectoryBrexResolver,
  findSchemaDirs,
  fingerprintDirs,
  type BrexResolver,
  type SchemaDir,
} from '@shuji-bonji/s1000d-core';
import { Libxml2SchemaValidator } from '@shuji-bonji/s1000d-core/xsd-libxml2';
import { ToolInputError } from '../errors.js';
import {
  ENV,
  csdbDirs,
  specDir,
  specDirHint,
  stackConfig,
  stackConfigWarnings,
} from '../config.js';

/**
 * 0.32.0 系の core に合わせ、ツール引数の `csdbDirs`（extraDirs）は廃止した。CSDB は起動時の設定
 * （S1000D_CSDB_DIR・設定ファイルの csdbDirs）だけで決める。関数の形は呼び出し側を変えないために残す
 */
export type ContextOptions = Record<string, never>;

function existingDirs(dirs: string[]): string[] {
  return [...new Set(dirs.filter((d) => existsSync(d) && statSync(d).isDirectory()))];
}

/** CSDB として探すフォルダー（S1000D_CSDB_DIR・設定ファイル） */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 呼び出し側の形を変えないため
export function csdbSearchDirs(_options: ContextOptions = {}): string[] {
  return existingDirs(csdbDirs());
}

/** 指定されたのに、存在しない（またはフォルダーでない）ために使わなかったもの */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 呼び出し側の形を変えないため
export function missingCsdbDirs(_options: ContextOptions = {}): string[] {
  return [...new Set(csdbDirs().filter((d) => !(existsSync(d) && statSync(d).isDirectory())))];
}

/** 使わなかったフォルダーの注記（無ければ空） */
export function missingCsdbDirsNotes(options: ContextOptions = {}): string[] {
  const missing = missingCsdbDirs(options);
  if (missing.length === 0) return [];
  return [
    `These CSDB folders from ${ENV.csdbDirs} / the config file do not exist or are not folders, and were not searched: ${missing.join(', ')}`,
  ];
}

/** BREX を探すフォルダー（CSDB ＋ 配布物） */
export function brexSearchDirs(options: ContextOptions = {}): string[] {
  const spec = specDir();
  return existingDirs([...csdbSearchDirs(options), ...(spec ? [spec] : [])]);
}

let validator: Libxml2SchemaValidator | undefined;
export function schemaValidator(): Libxml2SchemaValidator {
  validator ??= new Libxml2SchemaValidator();
  return validator;
}
export function disposeValidator(): void {
  validator?.dispose();
  validator = undefined;
}

const schemaDirCache = new Map<string, SchemaDir[]>();
/** `S1000D_SPEC_DIR` の下の xml_schema_flat/。未設定なら空 */
export function schemaDirs(): SchemaDir[] {
  const spec = specDir();
  if (!spec || !existsSync(spec)) return [];
  // 利用者が優先すると選んだ XSD のフォルダー（S1000D_SCHEMA_DIR か、設定ファイルの schemaDirs）
  const preferred = stackConfig().schemaDirs ?? [];
  const key = [spec, ...preferred].join('\0');
  let dirs = schemaDirCache.get(key);
  if (!dirs) {
    // 配布物のデータ辞書（data_dictionary_7/Files/xml_schema_flat/）にも XSD の写しがあるが、
    // そちらは xml.xsd を http://www.w3.org/2001/xml.xsd の絶対 URL で import していて、libxml2 が
    // ネットワークに出ようとして失敗する。「XML Schema Package」側だけを使う（core 0.2.1 でも除外する予定）
    dirs = findSchemaDirs([spec], { preferred }).filter(
      (d) => !/(^|[\\/])data_dictionary[^\\/]*[\\/]/i.test(d.dir),
    );
    schemaDirCache.set(key, dirs);
  }
  return dirs;
}

/** 索引と、それを作ったときのフォルダーの指紋 */
interface IndexEntry {
  index: CsdbIndex;
  fingerprint: string;
}
const indexCache = new Map<string, IndexEntry>();
/**
 * CSDB の索引。フォルダーの組み合わせごとに覚えるが、呼ぶたびに指紋（core の `fingerprintDirs`:
 * 相対パス・大きさ・更新時刻。ファイルの中身は読まない）を取り直し、索引を作ったときと違えば作り直す。
 * プロセスが動いている間に writer などが足した DM・PM・ICN も、次の呼び出しから見える
 */
export function csdbIndex(options: ContextOptions = {}): CsdbIndex | undefined {
  const dirs = csdbSearchDirs(options);
  if (dirs.length === 0) return undefined;
  const key = dirs.join('\0');
  const fingerprint = fingerprintDirs(dirs);
  let entry = indexCache.get(key);
  if (!entry || entry.fingerprint !== fingerprint) {
    entry = { index: CsdbIndex.fromDirs(dirs), fingerprint };
    indexCache.set(key, entry);
  }
  return entry.index;
}
/** テスト用。`schemaDirCache`（配布物の XSD のフォルダー）は配布物が変わらない前提で覚え続ける */
export function clearCaches(): void {
  indexCache.clear();
  schemaDirCache.clear();
}

export function brexResolver(options: ContextOptions = {}): BrexResolver {
  return createDirectoryBrexResolver(brexSearchDirs(options));
}

/** 設定が無いときに応答へ添える案内 */
export function configNotes(options: ContextOptions = {}): string[] {
  const notes: string[] = [
    ...stackConfigWarnings(),
    ...missingCsdbDirsNotes(options),
    ...(csdbIndex(options)?.walkNotes ?? []),
  ];
  if (!specDir()) {
    notes.push(
      `${ENV.specDir} is not set: XSD validation is reported as schema-not-found and the S1000D default BREX cannot be found. ${specDirHint()}`,
    );
  } else if (schemaDirs().length === 0) {
    notes.push(
      `No xml_schema_flat/ folder (containing brex.xsd) was found under ${ENV.specDir}=${specDir()}. Extract the "XML Schema Package" zip inside it.`,
    );
  }
  if (csdbSearchDirs(options).length === 0) {
    notes.push(
      `No CSDB folders: set ${ENV.csdbDirs} or add "csdbDirs" to ${stackConfig().configPath}, then restart the client. References to other data modules, publication modules and ICN files are reported as no-csdb.`,
    );
  }
  return notes;
}

/** CSDB のフォルダーが 1 つも無いときの誤り。使わなかったフォルダーがあれば詳細に書く */
export function noCsdbError(options: ContextOptions = {}, purpose = ''): ToolInputError {
  const missing = missingCsdbDirs(options);
  return new ToolInputError(
    'no-csdb',
    '/',
    `No CSDB folders${purpose}. Set ${ENV.csdbDirs} or add "csdbDirs" to ${stackConfig().configPath}, then restart the client.` +
      (missing.length > 0
        ? ` These folders do not exist or are not folders: ${missing.join(', ')}`
        : ''),
  );
}

/**
 * 引数のパスを、起動時に設定した場所（CSDB・入力の置き場所）の中の絶対パスにする。外・未設定なら、有無も確かめずに
 * LocationError で断る。相対パスは、各置き場所を基準に解く（core の resolveReadPath）
 */
export function resolvePathArg(path: string, pathArg = 'path'): string {
  return resolveReadPath(path, pathArg);
}

/**
 * データモジュールの入力（パスか XML 文字列）を XML 文字列にする。`pathArg` は誤りのときに返す引数の名前。
 * `path` は解いた絶対パス（相対パスで渡されたときも）
 */
export function loadXmlWithPath(
  input: { path?: string; xml?: string },
  maxBytes: number,
  pathArg = 'path',
): { xml: string; path?: string } {
  // path は、設定した場所の外なら、有無も確かめずに断る。xml と一緒に渡されたときも確かめる
  const path =
    input.path !== undefined && input.path.trim() !== ''
      ? resolvePathArg(input.path, pathArg)
      : undefined;
  if (input.xml !== undefined && input.xml.trim() !== '') {
    if (Buffer.byteLength(input.xml, 'utf8') > maxBytes)
      throw new ToolInputError('input-error', '/xml', `Inline XML exceeds ${maxBytes} bytes`);
    return { xml: input.xml, path };
  }
  if (path !== undefined) {
    if (!existsSync(path))
      throw new ToolInputError('file-not-found', `/${pathArg}`, `File not found: ${input.path}`);
    return { xml: readFileSync(path, 'utf8'), path };
  }
  throw new ToolInputError(
    'input-error',
    `/${pathArg}`,
    `Either "${pathArg}" or "xml" is required`,
  );
}

/** `loadXmlWithPath` の XML だけ */
export function loadXml(
  input: { path?: string; xml?: string },
  maxBytes: number,
  pathArg = 'path',
): string {
  return loadXmlWithPath(input, maxBytes, pathArg).xml;
}
