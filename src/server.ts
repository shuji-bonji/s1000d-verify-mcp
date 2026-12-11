/**
 * s1000d-verify-mcp の組み立て。index.ts は起動だけを担い、テストからはこの関数を直接叩く。
 */
import { McpServer, fromJsonSchema } from '@modelcontextprotocol/server';
import { ENV, PACKAGE_INFO, SERVER_INFO } from './config.js';
import { tools } from './tools/definitions.js';
import { toolHandlers } from './tools/handlers.js';
import {
  CSDB_DIRS_ARGUMENT_REMOVED,
  REPORT_PATH_ARGUMENT_REMOVED,
  LOCATIONS_INSTRUCTIONS,
  LocationError,
  locationsInstructionsPrefix,
  rejectRemovedArguments,
} from '@shuji-bonji/s1000d-core';
import { ToolInputError } from './errors.js';

/**
 * `initialize` の応答としてクライアントへ返す説明。README やツール説明より早く読まれる。
 *
 * 潰したい誤解:
 * 1. XSD と BREX に通れば S1000D 準拠だと読まれること。nonContextRules と人が読むビジネスルール文書が残る。
 * 2. XSD が見つからないときに「検証した」と読まれること。schema.state は schema-not-found になる。
 *    文書の版と違う版の XSD しか無いときも同じで、別の版の XSD では検証しない（shuji-bonji/s1000d-stack#33）。
 * 3. BREX ルールの意味や値の意味までここで分かると読まれること。それは s1000d-brex-mcp の explain_brex / lookup_value。
 * 4. 仕様書の章への dmRef（モデル識別コード S1000D）を「参照切れ」と読まれること。別枠で返す。
 * 5. suggest_fixes の候補の外の値を LLM が提案すること（design/agent-platform.md「修正提案の設計」、D-18・D-19）。
 */
const INSTRUCTIONS = `This server VERIFIES S1000D data modules: XML schema (XSD) validation with the user's own S1000D schemas, BREX (Business Rules Exchange) checks along the brexDmRef chain, and reference resolution. It also RECONCILES a data module list (DML) or data dispatch note (DDN) with the CSDB (reconcile_dml: found / issue-mismatch / not-found per entry, and the DMs and PMs the DML does not list). Every result carries a "verification" status (VerificationStatus) with one state per step: schema (valid / invalid / schema-not-found / not-run), brex (passed / violations / incomplete / not-run), references (resolved / unresolved / not-run).

It does NOT do the following:
- It does not decide S1000D conformance. schema "valid" plus brex "passed" means only that the XSD and the machine-checkable BREX rules found nothing; nonContextRules are returned as manualChecks for a person, and the project's human-readable business rules are outside any tool.
- It does not interpret severity codes (brsl01..brsl99) or explain BREX rules and value meanings; use s1000d-brex-mcp (explain_brex, lookup_value) for that.
- It does not evaluate applicability (which product a passage applies to); check_references only verifies that applicRefId targets exist. Use s1000d-reader-mcp for applicability. The only exception is suggest_fixes with "product": it reports applicability that cannot be decided because the product lacks a value, with candidate values.
- It does not apply fixes. suggest_fixes only returns candidates.
- It does not interpret DML values: dmlType, dmlEntryType and issueType are returned as the XSD enumerations. reconcile_dml compares identifiers and issues only; it does not check the content of the listed objects (use verify_csdb for that).
- It does not ship any S1000D specification, XSD or default BREX. The user must download the distribution from s1000d.org and set ${ENV.specDir} to the extracted folder (the XSDs are found in its xml_schema_flat/ folder; the issue is read from brex.xsd). Instead of the environment variable, {"specDir": "/absolute/path"} can be written to ~/.config/s1000d-stack/config.json (for hosts that do not pass environment variables to plugins). Project data modules are found via ${ENV.csdbDirs} or "csdbDirs" in that config file; folders that do not exist are skipped and listed in _notes.

An input the server cannot use comes back as {"error": {"code": "...", "path": "/path", "detail": "..."}} (not as a tool failure), in the same shape as s1000d-writer-mcp. code is "file-not-found" (the file at that argument does not exist), "no-csdb" (no CSDB folder is set; tell the user to set it) or "input-error" (the argument is malformed or missing). path names the argument to fix. Fix it and call again.

${LOCATIONS_INSTRUCTIONS}

Reading results: "schema-not-found" is not "valid" — the schema step did not run; call list_schemas to see what was found. A document is validated only against the XSD of its own S1000D issue (the S1000D_<issue> part of xsi:noNamespaceSchemaLocation). When only the schemas of another issue are present, the result is schema-not-found and verification.schema.missingIssue is {"needed": "<issue of the document>", "found": [<issues that were found>]}: stop, tell the user that the distribution of the "needed" issue is missing, and follow the steps in _notes (download it from S1000D Downloads, extract it under ${ENV.specDir}, confirm with list_schemas, run again). Do not report the schema step as checked, and do not work around it by passing another "issue". verification.schema.issueNotCompared (document / schema / both) on a valid or invalid result means the two issues could not be compared; say so. brex "incomplete" means a BREX in the chain was missing or a rule could not be evaluated; treat it as not checked. references.specificationReferences lists dmRef to the S1000D specification itself (modelIdentCode "S1000D"); they are never in a CSDB and are not errors. They are not counted in any "unresolved" number (verification.references.unresolvedCount, references.unresolvedCount, counts.dmRef.unresolved): verification.references.state is "resolved" when they are the only unresolved references, and verification.references.specificationReferences gives their number. An XSD-invalid document can produce misleading BREX findings.

Fix suggestions (suggest_fixes): every candidate is decided by the server from the BREX rule, the XSD definition, the CSDB, the ids in the document or the ACT/CCT/PCT; "source" says which. Do NOT propose a value that is not among the candidates. When "confidence" is "none", or when the candidates do not fit the user's intent, ask the user instead of inventing a value. A candidate with valueForm "range" or "pattern" is a constraint, not a value: ask the user for a value that satisfies it. action "provide" means a value for the product used to evaluate applicability, not a change to the document. suggest_fixes does not apply fixes and does not decide conformance; verify again after the document has been changed.

Costly options: verify_csdb runs all steps on every object; use "skip" and "limit" for large CSDBs, and "reportFile" (with the report folder S1000D_REPORT_DIR set) to keep the details out of the response.

Every response ends with "_server": {"name", "version", "core"}: the package name and version of the server that answered, and the version of @shuji-bonji/s1000d-core it has loaded. They describe the running process, not what is installed on disk. If they differ from the versions you expect (for example, a version published after the host was started), the host is still running an older process and must be restarted.`;

/**
 * 応答の本文を JSON の文字列にする。最後の項目に、答えたサーバーの名前と版、読み込んだ core の版を足す（D-38）。
 * 成功・想定内の失敗・想定外の失敗のすべての応答がここを通る。
 */
function responseText(body: unknown): string {
  const obj =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : { result: body };
  return JSON.stringify({ ...obj, _server: SERVER_INFO }, null, 2);
}

export function buildServer(): McpServer {
  const server = new McpServer(
    { name: PACKAGE_INFO.name, version: PACKAGE_INFO.version },
    // 場所が未設定なら、先頭に IMPORTANT — NOT CONFIGURED を置く（接続ごとに設定を読み直す）
    { instructions: locationsInstructionsPrefix() + INSTRUCTIONS },
  );
  for (const tool of tools) {
    const handler = toolHandlers[tool.name];
    if (!handler) throw new Error(`No handler registered for tool: ${tool.name}`);
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        annotations: tool.annotations,
        inputSchema: fromJsonSchema<Record<string, unknown>>(tool.inputSchema),
      },
      async (args) => {
        try {
          // 廃止した引数は、黙って無視せずに断る（別の CSDB を読んだ・書いたと気づかれないため）
          rejectRemovedArguments(args as Record<string, unknown>, {
            csdbDirs: CSDB_DIRS_ARGUMENT_REMOVED,
            reportPath: REPORT_PATH_ARGUMENT_REMOVED,
          });
          const result = await handler(args as Record<string, unknown>);
          return { content: [{ type: 'text' as const, text: responseText(result) }] };
        } catch (error) {
          // 呼び出し側が直せる、想定内の失敗は isError にせず、writer と同じ形で返す
          // ツールの引数のパスが、設定した場所の外・未設定・廃止した引数。読み書きする前に断っている
          if (error instanceof LocationError) {
            const body = {
              error: {
                code: error.code,
                path: `/${error.argument}`,
                detail: error.detail,
                ...error.extra,
              },
            };
            return { content: [{ type: 'text' as const, text: responseText(body) }] };
          }
          if (error instanceof ToolInputError) {
            const body = { error: { code: error.code, path: error.path, detail: error.detail } };
            return { content: [{ type: 'text' as const, text: responseText(body) }] };
          }
          const message = error instanceof Error ? error.message : String(error);
          return {
            content: [{ type: 'text' as const, text: responseText({ error: message }) }],
            isError: true,
          };
        }
      },
    );
  }
  return server;
}
