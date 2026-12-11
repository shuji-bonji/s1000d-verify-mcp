/**
 * ツールの実装。definitions.ts の name と 1 対 1 で対応する。
 * 検証の中身はすべて s1000d-core（verifyDataModule ほか）。ここは引数の解釈と応答の形だけ。
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  resolveReportFile,
  collectReferences,
  defaultXmlEngine,
  findApplicTables,
  findUndeterminedApplicability,
  formatDmc,
  buildSchemaLocation,
  compareIssues,
  isIssueString,
  S1000D_DOWNLOADS_URL,
  missingIssueHowTo,
  brexIssueNotes,
  schemaIssueNotes,
  locateXsd,
  readDataModuleInfo,
  readTargetIdent,
  readDdn,
  readDml,
  reconcileDdn,
  reconcileDml,
  resolveBrexChain,
  resolveReferences,
  suggestFixes,
  verifyDataModule,
  type BrexCheckReport,
  type BrexDocument,
  type BrexResolver,
  type Fix,
  type Product,
  type Reference,
  type ReferenceReport,
  type SuggestFixesOptions,
  type CsdbIndex,
  type CsdbObject,
  type VerifyOptions,
  type VerifyResult,
} from '@shuji-bonji/s1000d-core';
import { ENV, LIMITS, specDir, stackConfig } from '../config.js';
import {
  brexResolver,
  brexSearchDirs,
  configNotes,
  csdbIndex,
  csdbSearchDirs,
  loadXmlWithPath,
  schemaDirs,
  schemaValidator,
  type ContextOptions,
  noCsdbError,
} from '../services/context.js';
import { ToolInputError } from '../errors.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
export type ToolHandler = (args: Args) => Promise<unknown>;

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}
function strArray(v: unknown): string[] | undefined {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
}
function int(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : def;
  return Math.min(max, Math.max(min, n));
}

const STANDARD_NOTES = [
  'This result does not decide S1000D conformance. "valid" and "passed" mean only that the XML schema and the machine-checkable BREX rules found no error; nonContextRules (manualChecks) and the project\'s human-readable business rules remain.',
  'Severity codes (brslNN) are project-defined and are passed through, not interpreted.',
];

/** core の VerifyOptions を、ツール引数と環境から組み立てる */
function verifyOptions(args: Args, ctx: ContextOptions, path?: string): VerifyOptions {
  const skip = new Set(strArray(args.skip) ?? []);
  const dirs = schemaDirs();
  return {
    path,
    schema: skip.has('schema') ? false : { validator: schemaValidator(), schemaDirs: dirs },
    brex: skip.has('brex') ? false : { resolver: brexResolver(ctx) },
    references: skip.has('references') ? false : { csdb: csdbIndex(ctx) },
  };
}

function trimBrex(report: BrexCheckReport | undefined, maxPerLayer: number) {
  if (!report) return undefined;
  return {
    target: report.target,
    passed: report.passed,
    unresolvedBrex: report.unresolved.map((u) => formatDmc(u.dmCode)),
    layers: report.layers.map((l) => ({
      brex: { dmCode: formatDmc(l.brex.dmCode), issueInfo: l.brex.issueInfo, title: l.brex.title },
      evaluatedRules: l.evaluatedRules,
      violationCount: l.violations.length,
      // brexDmRef が指した発行番号と、照合に使った発行番号（shuji-bonji/s1000d-stack#37）
      ...(l.selection ? { selection: l.selection } : {}),
      violations: l.violations.slice(0, maxPerLayer),
      skipped: l.skipped,
      manualChecks: l.manualChecks,
    })),
  };
}

function isSpecReference(r: Reference): boolean {
  return r.kind === 'dmRef' && r.ref.dmCode.modelIdentCode.toUpperCase() === 'S1000D';
}

function trimReferences(
  report: ReferenceReport | undefined,
  max: number,
  includeResolved: boolean,
) {
  if (!report) return undefined;
  const spec = report.unresolved.filter((u) => isSpecReference(u.reference));
  const others = report.unresolved.filter((u) => !isSpecReference(u.reference));
  const describe = (u: ReferenceReport['unresolved'][number]) => ({
    kind: u.reference.kind,
    target: u.target,
    reason: u.reason,
    message: u.message,
    context: u.reference.context,
    location: u.reference.location,
  });
  // counts の unresolved も、unresolvedCount と同じく仕様書への dmRef を含めない（verification.references と揃える）
  const counts = {
    ...report.counts,
    dmRef: { ...report.counts.dmRef, unresolved: report.counts.dmRef.unresolved - spec.length },
  };
  return {
    checked: report.checked,
    counts,
    unresolvedCount: others.length,
    unresolved: others.slice(0, max).map(describe),
    /** 仕様書（モデル識別コード S1000D）への dmRef。CSDB には無いので別枠 */
    specificationReferences: {
      count: spec.length,
      targets: [...new Set(spec.map((u) => u.target))].slice(0, max),
    },
    resolved: includeResolved
      ? report.resolved.slice(0, max).map((r) => ({
          kind: r.reference.kind,
          target: r.target,
          path: r.path,
          foundIssueInfo: r.foundIssueInfo,
          issueMismatch: r.issueMismatch,
          notation: r.notation,
          externalApplic: r.externalApplic,
          context: r.reference.context,
        }))
      : undefined,
    issueMismatches: report.resolved.filter((r) => r.issueMismatch).length,
  };
}

/**
 * 同じ版で中身の違う XSD のフォルダーがほかにあるときの注記。どれを使ったかと、選び方を知らせる。
 * 使うのは見つかった順の先頭（利用者が選んだフォルダーがあれば、それが先頭になる）
 */
function schemaChoiceNotes(r: VerifyResult): string[] {
  const locate = r.schema?.locate;
  if (!locate || !locate.ok || !locate.otherCandidates?.length) return [];
  const chosen = locate.schemaDir;
  return [
    `XSD: ${locate.otherCandidates.length} other folder(s) hold S1000D Issue ${locate.issue ?? '(unknown)'} schemas with different content (${locate.otherCandidates.map((d) => d.dir).join(', ')}). Used: ${chosen.dir}${chosen.preferred ? ` (chosen by ${ENV.schemaDirs} / "schemaDirs")` : ' (first by name; not chosen by the user)'}. The result can differ with the other schemas. To choose, set ${ENV.schemaDirs} or write {"schemaDirs": ["<folder>"]} to ${stackConfig().configPath}; ask the user which schemas the project uses.`,
  ];
}

function resultNotes(r: VerifyResult, ctx: ContextOptions): string[] {
  const notes = [
    ...STANDARD_NOTES,
    ...configNotes(ctx),
    ...schemaChoiceNotes(r),
    ...schemaIssueNotes(r.status.schema, specDir()),
    ...brexIssueNotes(r.status.brex),
  ];
  if (r.status.schema.state === 'invalid') {
    notes.push(
      'The document has XML schema errors. BREX findings on such a document may be caused by, or hidden by, the schema errors.',
    );
  }
  if (r.status.brex.state === 'incomplete' || r.status.brex.unresolved.length > 0) {
    notes.push(
      `Some BREX in the chain were not found (${r.status.brex.unresolved.join(', ') || 'rules could not be evaluated'}). Searched: ${brexSearchDirs(ctx).join(', ') || '(none)'}. Treat the BREX result as incomplete.`,
    );
  }
  if (r.status.brex.manualChecks > 0) {
    notes.push(
      `${r.status.brex.manualChecks} nonContextRule(s) must be checked by a person (see brex.layers[].manualChecks).`,
    );
  }
  return notes;
}

async function verifyDataModuleTool(args: Args) {
  const { xml, path } = loadXmlWithPath(
    { path: str(args.path), xml: str(args.xml) },
    LIMITS.maxInlineXmlBytes,
  );
  const ctx: ContextOptions = {};
  const r = await verifyDataModule(xml, verifyOptions(args, ctx, path));
  return {
    verification: r.status,
    schema: {
      xsdPath: r.schema.xsdPath,
      validator: r.schema.validator,
      errorCount: r.schema.errors.length,
      errors: r.schema.errors.slice(
        0,
        int(args.maxSchemaErrors, LIMITS.defaultSchemaErrors, 1, LIMITS.maxSchemaErrors),
      ),
      locate:
        r.schema.locate && !r.schema.locate.ok
          ? {
              reason: r.schema.locate.reason,
              message: r.schema.locate.message,
              ...(r.schema.locate.missingIssue
                ? { missingIssue: r.schema.locate.missingIssue }
                : {}),
            }
          : undefined,
    },
    brex: trimBrex(r.brex, int(args.maxViolationsPerLayer, LIMITS.maxViolationsPerLayer, 1, 5000)),
    references: trimReferences(
      r.references,
      int(args.maxUnresolvedRefs, LIMITS.defaultUnresolvedRefs, 1, 5000),
      false,
    ),
    _notes: resultNotes(r, ctx),
  };
}

async function validateSchemaTool(args: Args) {
  const { xml, path } = loadXmlWithPath(
    { path: str(args.path), xml: str(args.xml) },
    LIMITS.maxInlineXmlBytes,
  );
  const r = await verifyDataModule(xml, {
    path,
    schema: { validator: schemaValidator(), schemaDirs: schemaDirs(), issue: str(args.issue) },
  });
  const notes = [
    ...configNotes({}),
    ...schemaChoiceNotes(r),
    ...schemaIssueNotes(r.status.schema, specDir()),
  ];
  if (!r.status.wellFormed)
    notes.push('The document is not well-formed XML; schema validation was not run.');
  // "issue" を渡して、文書に書かれた版と違う版の XSD で検証したとき
  const forced = str(args.issue);
  const declared = r.status.target.issue;
  const used = r.status.schema.issue;
  if (
    forced &&
    declared &&
    used &&
    (r.status.schema.state === 'valid' || r.status.schema.state === 'invalid') &&
    isIssueString(declared) &&
    isIssueString(used) &&
    compareIssues(declared, used) !== 0
  )
    notes.push(
      `The document says it follows S1000D Issue ${declared}, but it was validated against the Issue ${used} schemas because "issue" was passed. "${r.status.schema.state}" here says nothing about whether the document follows Issue ${declared}.`,
    );
  return {
    target: r.status.target,
    wellFormed: r.status.wellFormed,
    schema: {
      ...r.status.schema,
      errorCount: r.schema.errors.length,
      errors: r.schema.errors.slice(
        0,
        int(args.maxErrors, LIMITS.defaultSchemaErrors, 1, LIMITS.maxSchemaErrors),
      ),
      locate:
        r.schema.locate && !r.schema.locate.ok
          ? {
              reason: r.schema.locate.reason,
              message: r.schema.locate.message,
              ...(r.schema.locate.missingIssue
                ? { missingIssue: r.schema.locate.missingIssue }
                : {}),
            }
          : undefined,
    },
    _notes: notes,
  };
}

async function checkReferencesTool(args: Args) {
  const { xml, path } = loadXmlWithPath(
    { path: str(args.path), xml: str(args.xml) },
    LIMITS.maxInlineXmlBytes,
  );
  const ctx: ContextOptions = {};
  const kinds = new Set(strArray(args.kinds) ?? []);
  const parsed = defaultXmlEngine.parse(xml);
  const info = readDataModuleInfo(xml);
  const collected = collectReferences(parsed.document);
  if (kinds.size > 0) collected.references = collected.references.filter((r) => kinds.has(r.kind));
  const report = resolveReferences(collected, { csdb: csdbIndex(ctx) });
  const max = int(args.maxItems, LIMITS.defaultUnresolvedRefs, 1, 5000);
  return {
    target: {
      // verify_data_module の verification.target と同じ識別（dmodule 以外はその文書のコードと発行番号。#41）
      ...readTargetIdent(info, parsed.document),
      schemaName: info.schemaName,
      issue: info.issue,
      path,
    },
    entityDeclarations: [...collected.entities.values()],
    references: trimReferences(report, max, args.includeResolved === true),
    searched: csdbSearchDirs(ctx),
    _notes: [
      ...configNotes(ctx),
      'Applicability is not evaluated here: applicRef only checks that the id exists (in this document, or via referencedApplicGroupRef/applicRef). Use s1000d-reader-mcp to evaluate applicability for a product.',
    ],
  };
}

/**
 * レポートを書く。上書きしないときは 'wx' で開き、確かめてから書くまでの間にできたファイルも置き換えない
 */
function writeReport(path: string, overwrite: boolean, text: string): void {
  try {
    writeFileSync(path, text, { flag: overwrite ? 'w' : 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST')
      throw new ToolInputError(
        'report-exists',
        '/reportFile',
        'The report file already exists; pass overwrite: true to replace it, or use another name.',
      );
    throw e;
  }
}

async function verifyCsdbTool(args: Args) {
  // reportFile（書き先）は、レポートの出力先（S1000D_REPORT_DIR）からの相対パス。検証を始める前に形と場所を確かめる
  const reportFileArg = str(args.reportFile);
  const reportTarget =
    reportFileArg !== undefined ? resolveReportFile(reportFileArg, 'reportFile') : undefined;
  const overwrite = args.overwrite === true;
  if (reportTarget !== undefined && !overwrite && existsSync(reportTarget))
    throw new ToolInputError(
      'report-exists',
      '/reportFile',
      `${reportFileArg} already exists in the report folder; pass overwrite: true to replace it, or use another name.`,
    );
  const ctx: ContextOptions = {};
  const index = csdbIndex(ctx);
  if (!index) {
    throw noCsdbError(ctx, ' to verify');
  }
  const include = new Set(strArray(args.include) ?? ['dm', 'pm']);
  const objects = index.objects.filter((o) => include.has(o.kind));
  const offset = int(args.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = int(args.limit, LIMITS.defaultBatch, 1, LIMITS.maxBatch);
  const page = objects.slice(offset, offset + limit);
  const results: Array<{ path: string; verification?: VerifyResult['status']; error?: string }> =
    [];
  const full: Array<Record<string, unknown>> = [];
  const totals = {
    objects: objects.length,
    verified: 0,
    schemaValid: 0,
    schemaInvalid: 0,
    schemaNotFound: 0,
    /** schemaNotFound のうち、文書の版と違う版の XSD しか無かったもの */
    schemaIssueMismatch: 0,
    brexPassed: 0,
    brexViolations: 0,
    brexIncomplete: 0,
    /** 連鎖の中の既定 BREX の版が文書の版と違い、その層に照合しなかったもの（brex.missingIssue） */
    brexIssueMismatch: 0,
    /** 照合はしたが、連鎖が S1000D の既定 BREX に届かなかったもの（brex.defaultBrexReached が false で、見つからない BREX は無い） */
    brexWithoutDefaultBrex: 0,
    /** brexDmRef が指した発行番号の BREX が無く、別の版で照合した層を持つもの（brex.layerIssues[].requestedNotFound） */
    brexRequestedIssueNotFound: 0,
    /** 照合に使った BREX より新しい版が CSDB にある層を持つもの（brex.layerIssues[].newerIssue） */
    brexNewerIssueAvailable: 0,
    /** 作業中の版の BREX で照合した層を持つもの（brex.layerIssues[].inWork） */
    brexInWork: 0,
    referencesUnresolved: 0,
    unreadable: 0,
  };
  /** 足りない版 → その版の文書の数 */
  const missingIssues = new Map<string, number>();
  const t0 = performance.now();
  for (const o of page) {
    try {
      const xml = index.read(o);
      const r = await verifyDataModule(xml, verifyOptions(args, ctx, o.path));
      results.push({ path: o.path, verification: r.status });
      totals.verified++;
      if (r.status.schema.state === 'valid') totals.schemaValid++;
      else if (r.status.schema.state === 'invalid') totals.schemaInvalid++;
      else if (r.status.schema.state === 'schema-not-found') {
        totals.schemaNotFound++;
        const needed = r.status.schema.missingIssue?.needed;
        if (needed !== undefined) {
          totals.schemaIssueMismatch++;
          missingIssues.set(needed, (missingIssues.get(needed) ?? 0) + 1);
        }
      }
      if (r.status.brex.state === 'passed') totals.brexPassed++;
      else if (r.status.brex.state === 'violations') totals.brexViolations++;
      else if (r.status.brex.state === 'incomplete') totals.brexIncomplete++;
      if (r.status.brex.missingIssue) totals.brexIssueMismatch++;
      else if (
        r.status.brex.defaultBrexReached === false &&
        r.status.brex.unresolved.length === 0 &&
        r.status.brex.layers > 0
      )
        totals.brexWithoutDefaultBrex++;
      const layerIssues = r.status.brex.layerIssues ?? [];
      if (layerIssues.some((l) => l.requestedNotFound)) totals.brexRequestedIssueNotFound++;
      if (layerIssues.some((l) => l.newerIssue !== undefined && !l.requestedNotFound))
        totals.brexNewerIssueAvailable++;
      if (layerIssues.some((l) => l.inWork)) totals.brexInWork++;
      if (r.status.references.state === 'unresolved') totals.referencesUnresolved++;
      if (reportTarget !== undefined) {
        full.push({
          path: o.path,
          verification: r.status,
          schemaErrors: r.schema.errors,
          brex: trimBrex(r.brex, 5000),
          references: trimReferences(r.references, 5000, true),
        });
      }
    } catch (e) {
      totals.unreadable++;
      results.push({ path: o.path, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const elapsedMs = Math.round(performance.now() - t0);
  const missingSchemaIssues = [...missingIssues].map(([needed, objects]) => ({ needed, objects }));
  let reportPath: string | undefined;
  if (reportTarget !== undefined) {
    reportPath = reportTarget;
    // サブフォルダーは出力先の中にだけ作る（resolveReportFile が出力先の中であることを確かめてある）
    mkdirSync(dirname(reportTarget), { recursive: true });
    writeReport(
      reportTarget,
      overwrite,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          searched: csdbSearchDirs(ctx),
          totals,
          ...(missingSchemaIssues.length > 0 ? { missingSchemaIssues } : {}),
          results: full,
        },
        null,
        2,
      ),
    );
  }
  const notes = [...STANDARD_NOTES, ...configNotes(ctx)];
  if (missingSchemaIssues.length > 0) {
    notes.push(
      `XSD validation was NOT run for ${totals.schemaIssueMismatch} object(s), because the schemas of their S1000D issue were not found (${missingSchemaIssues.map((m) => `Issue ${m.needed}: ${m.objects} object(s)`).join('; ')}). They are counted in totals.schemaNotFound, not in schemaValid. Tell the user which issues are missing. ${missingIssueHowTo(
        missingSchemaIssues.map((m) => m.needed),
        specDir(),
      )}`,
    );
  }
  if (totals.brexIssueMismatch > 0) {
    notes.push(
      `BREX: for ${totals.brexIssueMismatch} object(s), the default BREX layer was NOT checked, because their BREX chain leads to the default BREX of another S1000D issue than the issue the object follows (results[].verification.brex.missingIssue; counted in totals.brexIssueMismatch). This is not a pass. Tell the user which objects these are; which BREX an object follows is the project's decision.`,
    );
  }
  if (totals.brexWithoutDefaultBrex > 0) {
    notes.push(
      `BREX: for ${totals.brexWithoutDefaultBrex} object(s), the BREX chain does not reach an S1000D default BREX (it ends in a BREX that refers to itself or to no BREX). The layers in the chain were checked; the rules of the S1000D default BREX were not (counted in totals.brexWithoutDefaultBrex).`,
    );
  }
  if (totals.brexRequestedIssueNotFound > 0) {
    notes.push(
      `BREX: for ${totals.brexRequestedIssueNotFound} object(s), a brexDmRef in the chain names an issue of a BREX that was not found, and the newest issue of that BREX was used instead (results[].verification.brex.layerIssues[].requestedNotFound; counted in totals.brexRequestedIssueNotFound). Their BREX result is against the issue used, not the issue named. Tell the user which objects these are.`,
    );
  }
  if (totals.brexNewerIssueAvailable > 0) {
    notes.push(
      `BREX: for ${totals.brexNewerIssueAvailable} object(s), a BREX in the chain was checked at the issue named by the brexDmRef, and a newer issue of that BREX is also in the CSDB and was NOT used (results[].verification.brex.layerIssues[].newerIssue; counted in totals.brexNewerIssueAvailable). Their BREX result does not show that they follow the rules of the newer issue. Tell the user; whether a brexDmRef should name the newer issue is the project's decision.`,
    );
  }
  if (totals.brexInWork > 0) {
    notes.push(
      `BREX: for ${totals.brexInWork} object(s), a BREX in the chain was checked at an in-work issue (results[].verification.brex.layerIssues[].inWork; counted in totals.brexInWork). The rules of an in-work BREX are not released and can still change.`,
    );
  }
  if (offset + page.length < objects.length) {
    notes.push(
      `Only ${page.length} of ${objects.length} objects were verified in this call. Continue with offset=${offset + page.length}.`,
    );
  }
  return {
    searched: csdbSearchDirs(ctx),
    page: { offset, returned: page.length, total: objects.length },
    totals,
    ...(missingSchemaIssues.length > 0 ? { missingSchemaIssues } : {}),
    elapsedMs,
    reportPath,
    results,
    _notes: notes,
  };
}

/** 1 回の呼び出しの中で同じ BREX を 2 度読まないための解決器（検証と修正提案の両方で連鎖をたどるため） */
function memoResolver(inner: BrexResolver): BrexResolver {
  const cache = new Map<string, Promise<BrexDocument | undefined>>();
  const resolver: BrexResolver = (ref) => {
    // brexDmRef が発行番号を指していれば、その版の BREX が返る。版も鍵に入れる（shuji-bonji/s1000d-stack#37）
    const key = `${formatDmc(ref.dmCode)}_${ref.issueInfo ? `${ref.issueInfo.issueNumber}-${ref.issueInfo.inWork}` : ''}`;
    let hit = cache.get(key);
    if (!hit) {
      hit = Promise.resolve(inner(ref));
      cache.set(key, hit);
    }
    return hit;
  };
  // 「もっと新しい版がある」を知らせるのに使う。包んだ解決器が持っていれば、そのまま渡す
  if (inner.availableIssues) resolver.availableIssues = inner.availableIssues;
  return resolver;
}

function stringRecord(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object') return {};
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).filter(
      (e): e is [string, string] => typeof e[1] === 'string',
    ),
  );
}

function isSpecificationFix(f: Fix): boolean {
  return f.kind === 'reference' && f.source === 'modelIdentCode S1000D';
}

async function suggestFixesTool(args: Args) {
  const { xml, path } = loadXmlWithPath(
    { path: str(args.path), xml: str(args.xml) },
    LIMITS.maxInlineXmlBytes,
  );
  const ctx: ContextOptions = {};
  const resolver = memoResolver(brexResolver(ctx));
  const options = verifyOptions(args, ctx, path);
  if (options.brex) options.brex = { resolver };
  const r = await verifyDataModule(xml, options);
  const notes = resultNotes(r, ctx);
  if (!r.status.wellFormed) {
    return {
      verification: r.status,
      fixCount: 0,
      fixes: [],
      _notes: [...notes, 'The document is not well-formed XML; fix the XML syntax first.'],
    };
  }
  const csdb = csdbIndex(ctx);

  let brexLayers: BrexDocument[] | undefined;
  if (r.brex) {
    brexLayers = (await resolveBrexChain(r.info?.identAndStatus?.brexDmRef, resolver)).layers;
  }

  let applicability: SuggestFixesOptions['applicability'];
  let applicabilityInfo: Record<string, unknown> = { checked: false };
  if (args.product && typeof args.product === 'object') {
    const product: Product = {
      attributes: stringRecord(args.product.attributes),
      conditions: stringRecord(args.product.conditions),
    };
    const tables = findApplicTables(xml, csdb);
    const findings = findUndeterminedApplicability(xml, product);
    applicability = {
      findings,
      act: tables.act?.act,
      cct: tables.cct?.cct,
      pct: tables.pct?.pct,
    };
    applicabilityInfo = {
      checked: true,
      undetermined: findings.length,
      tables: { act: tables.act?.path, cct: tables.cct?.path, pct: tables.pct?.path },
      missingTables: tables.missing,
    };
  }

  const all = suggestFixes(r, { xml, csdb, brexLayers, applicability });
  const spec = all.filter(isSpecificationFix);
  const listed =
    args.includeSpecificationReferences === true ? all : all.filter((f) => !isSpecificationFix(f));
  const maxFixes = int(args.maxFixes, 200, 1, 5000);
  const maxCandidates = int(args.maxCandidates, 20, 1, 1000);
  const fixes = listed.slice(0, maxFixes).map((f) =>
    f.candidates.length > maxCandidates
      ? {
          ...f,
          candidates: f.candidates.slice(0, maxCandidates),
          candidateCount: f.candidates.length,
        }
      : f,
  );
  const byConfidence = { exact: 0, several: 0, none: 0 };
  for (const f of listed) byConfidence[f.confidence]++;

  if (listed.length > fixes.length)
    notes.push(
      `Only ${fixes.length} of ${listed.length} fixes are listed. Raise maxFixes to see more.`,
    );
  if (spec.length > 0 && args.includeSpecificationReferences !== true)
    notes.push(
      `${spec.length} dmRef(s) to the S1000D specification itself are not listed; they are not errors.`,
    );
  notes.push(
    'Choose only among the candidates. When confidence is "none", ask the user. Candidates with valueForm "range" or "pattern" are constraints; ask the user for a value that satisfies them.',
  );
  return {
    verification: r.status,
    fixCount: listed.length,
    byConfidence,
    fixes,
    omitted: {
      specificationReferences: args.includeSpecificationReferences === true ? 0 : spec.length,
    },
    applicability: applicabilityInfo,
    _notes: notes,
  };
}

async function listSchemasTool() {
  const spec = specDir();
  const dirs = schemaDirs();
  return {
    specDir: spec,
    schemaDirs: dirs.map((d) => ({
      dir: d.dir,
      issue: d.issue,
      xsdCount: d.xsdCount,
      schemaNames: d.schemaNames,
      // 中身が同じだったほかのフォルダー（1 つにまとめた写し）と、利用者が選んだフォルダーか
      ...(d.alsoAt ? { alsoAt: d.alsoAt } : {}),
      ...(d.preferred ? { preferred: true } : {}),
    })),
    example:
      dirs.length > 0
        ? // 見つかった先頭の版の文書を例にする（Issue 7 の配布物が無い環境で、例が issue-mismatch にならないように）
          locateXsd(
            buildSchemaLocation(
              'descript',
              dirs[0]!.issue && isIssueString(dirs[0]!.issue) ? dirs[0]!.issue : undefined,
            ),
            dirs,
          )
        : undefined,
    _notes: [
      ...configNotes({}),
      'The XSD for a document is chosen by the file name in its xsi:noNamespaceSchemaLocation, from the folder whose issue (read from brex.xsd) equals the S1000D_<issue> part of that URL. A folder of another issue is never used, even when it is the only one: the result is then schema-not-found with schema.missingIssue {needed, found}, and the distribution of the "needed" issue must be added.',
      `Distributions are downloaded by the user from S1000D Downloads (${S1000D_DOWNLOADS_URL}, linked from https://s1000d.org/) and extracted under ${ENV.specDir}; distributions of several issues can sit side by side.`,
      `Folders with identical content are listed once (alsoAt gives the other places). When several folders of the same issue differ in content (e.g. the distribution and a patch), the first one in schemaDirs is used; folders the user chose with ${ENV.schemaDirs} or "schemaDirs" in ${stackConfig().configPath} come first (preferred: true). Ask the user which schemas the project uses; do not choose for them.`,
    ],
  };
}

/** DML か DDN を 1 つ読んで CSDB と照合する。ルート要素で見分ける */
function reconcileOne(
  xml: string,
  path: string | undefined,
  index: CsdbIndex,
  opts: { includeFound: boolean; includeNotListed: boolean; maxItems: number },
): Record<string, unknown> {
  const root = defaultXmlEngine.parse(xml).document.documentElement?.nodeName;
  if (root === 'dml') {
    const dml = readDml(xml);
    if (!dml.ok) throw new ToolInputError('input-error', path ? '/path' : '/xml', dml.error);
    const r = reconcileDml(dml.value, index, { includeNotListed: opts.includeNotListed });
    const shown = r.entries.filter((e) => opts.includeFound || e.state !== 'found');
    return {
      kind: 'dml',
      path,
      dmlCode: r.dmlCode,
      issueInfo: dml.value.issueInfo,
      issueDate: dml.value.issueDate,
      issueType: dml.value.issueType,
      securityClassification: dml.value.securityClassification,
      brexDmRef: dml.value.brexDmRef ? formatDmc(dml.value.brexDmRef.dmCode) : undefined,
      entryCount: r.entryCount,
      counts: r.counts,
      entries: shown.slice(0, opts.maxItems).map((e) => ({
        state: e.state,
        kind: e.entry.kind,
        target: e.entry.target,
        listedIssueInfo:
          e.entry.dmRef?.issueInfo ?? e.entry.pmRef?.issueInfo ?? e.entry.dmlRef?.issueInfo,
        language: e.entry.dmRef?.language,
        title: e.entry.title,
        dmlEntryType: e.entry.dmlEntryType,
        issueType: e.entry.issueType,
        responsiblePartnerCompany: e.entry.responsiblePartnerCompany?.enterpriseCode,
        path: e.path,
        foundIssueInfo: e.foundIssueInfo,
        reason: e.reason,
        location: e.entry.location,
      })),
      entriesOmitted: Math.max(0, shown.length - opts.maxItems),
      notListedCount: r.notListed.length,
      notListed: r.notListed.slice(0, opts.maxItems),
    };
  }
  if (root === 'ddn') {
    const ddn = readDdn(xml);
    if (!ddn.ok) throw new ToolInputError('input-error', path ? '/path' : '/xml', ddn.error);
    const r = reconcileDdn(ddn.value, index);
    const shown = r.items.filter((i) => opts.includeFound || i.state !== 'found');
    return {
      kind: 'ddn',
      path,
      ddnCode: r.ddnCode,
      issueDate: ddn.value.issueDate,
      dispatchFrom: ddn.value.dispatchFrom,
      dispatchTo: ddn.value.dispatchTo,
      mediaIdent: ddn.value.mediaIdent,
      securityClassification: ddn.value.securityClassification,
      itemCount: r.itemCount,
      counts: r.counts,
      items: shown.slice(0, opts.maxItems).map((i) => ({
        state: i.state,
        fileName: i.item.fileName,
        listedIssueInfo: i.item.issueInfo,
        entityControlNumber: i.item.entityControlNumber,
        path: i.path,
        foundIssueInfo: i.foundIssueInfo,
        reason: i.reason,
        location: i.item.location,
      })),
      itemsOmitted: Math.max(0, shown.length - opts.maxItems),
    };
  }
  throw new ToolInputError(
    'input-error',
    path ? '/path' : '/xml',
    `Not a DML or DDN (root element is <${root ?? ''}>)`,
  );
}

async function reconcileDmlTool(args: Args) {
  const ctx: ContextOptions = {};
  const index = csdbIndex(ctx);
  if (!index) throw noCsdbError(ctx, ' to reconcile against');
  const opts = {
    includeFound: args.includeFound === true,
    includeNotListed: args.includeNotListed !== false,
    maxItems: int(args.maxItems, LIMITS.defaultUnresolvedRefs, 1, 5000),
  };
  const lists: Array<Record<string, unknown>> = [];
  if (str(args.path) || str(args.xml)) {
    const { xml, path } = loadXmlWithPath(
      { path: str(args.path), xml: str(args.xml) },
      LIMITS.maxInlineXmlBytes,
    );
    lists.push(reconcileOne(xml, path, index, opts));
  } else {
    const found = index.objects.filter((o: CsdbObject) => o.kind === 'dml' || o.kind === 'ddn');
    for (const o of found) {
      try {
        lists.push(reconcileOne(index.read(o), o.path, index, opts));
      } catch (e) {
        lists.push({
          kind: o.kind,
          path: o.path,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }
  const notes = [
    ...configNotes(ctx),
    'States: found = the object (and, when the list names an issue, that issue) is in the CSDB; issue-mismatch = the object exists but not the listed issue (foundIssueInfo is the latest in the CSDB); not-found = not in the CSDB; not-checked = commentRef entries are not indexed. notListed covers DMs and PMs whose modelIdentCode appears in the DML; language is ignored. dmlType / dmlEntryType / issueType are not interpreted.',
  ];
  if (lists.length === 0)
    notes.push('No DML or DDN file (DML-*.XML / DDN-*.XML) was found in the CSDB folders.');
  return { lists, listCount: lists.length, searched: csdbSearchDirs(ctx), _notes: notes };
}

export const toolHandlers: Record<string, ToolHandler> = {
  verify_data_module: verifyDataModuleTool,
  validate_schema: validateSchemaTool,
  check_references: checkReferencesTool,
  verify_csdb: verifyCsdbTool,
  suggest_fixes: suggestFixesTool,
  reconcile_dml: reconcileDmlTool,
  list_schemas: listSchemasTool,
};
