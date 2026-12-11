# @shuji-bonji/s1000d-verify-mcp

**English** | [日本語](./README.ja.md)

An MCP server that lets an LLM know, with evidence, how far an S1000D® data module has been checked. It performs three steps — validation against the XML schema (XSD), a check against BREX (Business Rules Exchange), and resolution of references (`dmRef`, `pmRef`, ICN, `internalRef` and `applicRefId`) — and returns the results combined into a single verification status (`verification`). This verification status has the same shape as the one `s1000d-reader-mcp` embeds in its content responses.

> [!IMPORTANT]
> This is a personal project and is not affiliated with ASD (Aerospace, Security and Defence Industries Association of Europe). S1000D® is a registered trademark of ASD.
> The S1000D specification, XML schemas, default BREX and official samples are not included in any package or repository, because their terms of use do not grant redistribution. To run XSD validation and checks against the default BREX, obtain them from [s1000d.org](https://s1000d.org/) yourself and point the `S1000D_SPEC_DIR` environment variable at the extracted folder.

## What it does

| Tool | Description |
|---|---|
| `verify_data_module` | Validates one data module in the order well-formedness → XSD → BREX chain → references, and returns `verification` (the verification status) together with the details of each step (line numbers of XSD violations, locations of BREX violations, unresolved references and their reasons). `verification.target` tells which document was verified: `dmCode`, or for other documents `pmCode`, `commentCode`, `dmlCode`, `ddnCode`, `updateCode`, `imfCode` or `scormContentPackageCode`, with `issueInfo` |
| `validate_schema` | Runs XSD validation only. The XSD to use is chosen from the file name in `xsi:noNamespaceSchemaLocation` and looked up under `xml_schema_flat/` below `S1000D_SPEC_DIR`. The issue is read from the `Issue number:` line at the top of `brex.xsd`. An XSD of an issue other than the document's is not used |
| `check_references` | Collects references of 5 kinds (`dmRef` / `pmRef` / ICN / `internalRef` / `applicRefId`) and returns whether each target exists, with a reason. A `dmRef` to a chapter of the specification (model identification code `S1000D`) is not a broken reference, so it is reported separately |
| `verify_csdb` | Validates the CSDB objects in a folder (DMC and PMC by default) in one run, and returns the verification status of each object and a count summary. Read the results in parts with `offset` / `limit`, and write the details to JSON with `reportPath` |
| `suggest_fixes` | Runs the same verification as `verify_data_module` and returns fix candidates for each finding. The server decides the candidates and adds their origin (BREX rule ID, XSD definition, CSDB, ids in the document, ACT/CCT/PCT) and their certainty (`exact` / `several` / `none`). If `product` is given, applicability that cannot be decided because the product lacks a value also gets candidate values. It does not apply fixes |
| `reconcile_dml` | Reconciles a data module list (DML) or a data dispatch note (DDN) with the CSDB. For each DML entry (`dmRef` / `pmRef` / `infoEntityRef` / `dmlRef`) and each DDN delivery item (`dispatchFileName`) it returns `found` / `issue-mismatch` (the object exists but not the listed issue; the latest issue in the CSDB is given) / `not-found` / `not-checked` (`commentRef`), plus the DMs and PMs that are in the CSDB but not listed in the DML (`notListed`). Omit both `path` and `xml` to reconcile every DML and DDN in the CSDB. `dmlType` / `dmlEntryType` / `issueType` are not interpreted |
| `list_schemas` | Returns the list of `xml_schema_flat/` folders found under `S1000D_SPEC_DIR` (issue, number of XSDs, schema names). Use it to investigate the cause of `schema-not-found` |

### Verification status (`verification`)

| Field | Value | Meaning |
|---|---|---|
| `schema.state` | `valid` / `invalid` / `schema-not-found` / `not-run` | XSD found and validated with 0 violations / violations found / the XSD of the document's issue was not found and validation did not run (reason in `reason`; when the issue differs, `missingIssue` names the missing issue) / skipped with `skip` |
| `brex.state` | `passed` / `violations` / `incomplete` / `not-run` | 0 violations in every layer / violations found / an unresolved BREX or a rule that cannot be evaluated / skipped, or no layer was checked (the document has no `brexDmRef`; when `noBrexDmRef` is `optional` (an IMF) or `not-in-schema` (a document other than a data module in Issue 4.0), its absence is not an error) |
| `references.state` | `resolved` / `unresolved` / `not-run` | 0 unresolved / unresolved references found / skipped |

`schema-not-found` is not `valid`. It means that XSD validation did not run.

### A document is not validated against the XSD of another issue

Only the XSD of the same issue as the document (`S1000D_<issue>` in `xsi:noNamespaceSchemaLocation`) is used. When the document follows Issue 4.0 and only the Issue 7 distribution is present, validation is not run and the result looks like this. Passing the Issue 7 XSD does not show that an Issue 4.0 document follows Issue 4.0.

```json
{
  "verification": {
    "target": { "issue": "4.0" },
    "schema": {
      "state": "schema-not-found",
      "reason": "issue-mismatch: The document follows S1000D Issue 4.0, but only XSD for Issue 7 was found. …",
      "missingIssue": { "needed": "4.0", "found": ["7"] }
    }
  }
}
```

Add the distribution of the issue in `missingIssue.needed` to validate the document.

1. Get the distribution of that issue from [S1000D Downloads](https://users.s1000d.org/) (linked from [s1000d.org](https://s1000d.org/)).
2. Extract its "XML Schema Package" zip into a folder under `S1000D_SPEC_DIR`. Several issues can sit side by side. The issue is read from `brex.xsd`, not from folder names.
3. Call `list_schemas` and check that the issue is listed.
4. Verify again.

The same steps are written in `_notes` of the response. `verify_csdb` returns the number of documents per missing issue in `missingSchemaIssues` (for example `[{ "needed": "4.0", "objects": 12 }]`) and in `totals.schemaIssueMismatch`.

> [!NOTE]
> When the issue of the document or of the XSD cannot be read, the two cannot be compared. The only XSD present is then used, and `schema.issueNotCompared` (`document` / `schema` / `both`) is set. Whether that XSD is the one for the document's issue has not been checked.

## What it does not do

> [!WARNING]
> - **It does not decide conformance to S1000D.** `schema: valid` and `brex: passed` mean only that no errors were found against the XSD and the BREX rules that a machine can check. `nonContextRules` (agreements written as prose) are returned as `manualChecks`, and a person makes the judgement. A project's business rules document is outside the scope of every tool.
> - It does not return explanations of BREX rules or the meaning of values. That is the job of `explain_brex` / `lookup_value` in `s1000d-brex-mcp`. Severity level codes (`brsl01` to `brsl99`) are returned as they are.
> - It does not evaluate applicability (which product the content applies to). `check_references` only looks at whether the target of `applicRefId` exists. The evaluation is done by `s1000d-reader-mcp`. The exception is `suggest_fixes` with `product`, which reports only applicability that cannot be decided because the product lacks a value.
> - It does not apply fixes to the document. `suggest_fixes` only returns candidates. Have the LLM choose among the candidates, and ask the user when `confidence` is `none` (the `instructions` say the same).
> - It does not interpret DML values (`dmlType` / `dmlEntryType` / `issueType`). `reconcile_dml` compares identifiers and issues only; it does not verify the content of the listed objects (use `verify_csdb` for that).

> [!NOTE]
> In a document that violates the XSD, elements may be in positions that differ from the specification, so BREX violations can be reported falsely or hidden. When `schema.state` is `invalid`, read the BREX results as a rough indication only (the response also says so in `_notes`).

## Configuration

| Environment variable | Description |
|---|---|
| `S1000D_SPEC_DIR` | The folder where you extracted the S1000D distribution you obtained. The XSDs (`xml_schema_flat/`; extract the inner "XML Schema Package" zip beforehand) and the default BREX (`DMC-S1000D-*-04-10-0301-00A-022A-D_*.XML`) are looked up below this folder. The copies of the XSDs inside the data dictionary are not used (their imports are absolute URLs and cannot be resolved offline) |
| `S1000D_CSDB_DIR` | The folder that holds the project's data modules. Several folders can be given, separated by `:` (`;` on Windows). The referenced DM, PM and ICN files and the BREX in the middle of the chain are looked up here |
| `S1000D_ALLOWED_DIRS` | Folders that paths given in tool arguments (`path`, `csdbDirs` and so on) may read and write. Several folders can be given, separated by `:` (`;` on Windows). When set, a path whose real location (symbolic links resolved) is not inside one of them is neither read nor written, and the tool returns `outside-allowed-dirs`. When not set, paths are not restricted (a line on standard error says so at startup). It can also be set with `allowedDirs` in the config file. `S1000D_CSDB_DIR` and `S1000D_SPEC_DIR` written in the environment or the config file are not checked |
| `S1000D_HTTP_TOKEN` | The token required when started with `--http` (at least 16 characters). When set, requests to the MCP endpoint must carry `Authorization: Bearer <token>`. It is required when `--host` is not a loopback address |

Folders can also be given with the tool argument `csdbDirs`. When the argument is given, only those folders are used; `S1000D_CSDB_DIR` and `csdbDirs` in the config file are not used (they are not added together). Folders that do not exist are skipped and listed in `_notes` of the response. When none is left, the tool returns `no-csdb` (below).

### Errors

An error that the caller can fix by changing an argument is not returned as a tool failure (`isError`) but in the same shape as s1000d-writer-mcp.

```json
{ "error": { "code": "file-not-found", "path": "/path", "detail": "File not found: /path/to/DMC-….XML" } }
```

| `code` | Meaning |
|---|---|
| `file-not-found` | There is no file at the path given in the argument |
| `no-csdb` | No CSDB folder exists (pass `csdbDirs` or set `S1000D_CSDB_DIR`) |
| `input-error` | An argument is malformed, or a required argument is missing |

`path` names the argument to fix (`/path`, `/csdbDirs` and so on), not a file path.

### Config file (when environment variables are not passed, as with plugins in Claude Desktop)

If `S1000D_SPEC_DIR` / `S1000D_CSDB_DIR` are not set, the server reads the config file `~/.config/s1000d-stack/config.json` (under `XDG_CONFIG_HOME` if it is set; `S1000D_CONFIG` changes the location). Claude Desktop does not pass environment variables to servers installed as plugins, and does not substitute `${VAR}` written in the plugin's `env`. When you install the server as a plugin, write the folders here.

```json
{
  "specDir": "/path/to/s1000d/issue-7",
  "csdbDirs": ["/path/to/your/csdb"]
}
```

Environment variables take precedence when they are set. Paths that start with `~/` are accepted. The config file is read again on every call, so the server does not need to be restarted after you edit it.

#### Folders the server may read and write (`allowedDirs`)

You can restrict the paths given in tool arguments (`path`, `csdbDirs` and so on) to folders you choose. This keeps the server from reading or writing unrelated files when the LLM follows instructions found in a document it has read. When the server is installed as a plugin, write them in the config file (the environment variable is `S1000D_ALLOWED_DIRS`).

```json
{
  "specDir": "/path/to/s1000d/issue-7",
  "csdbDirs": ["/path/to/project/csdb"],
  "allowedDirs": ["/path/to/project"]
}
```

- When it is not written, paths are not restricted. The server says so in one line on standard error at startup.
- When it is written, an argument whose real location (symbolic links resolved) is not inside one of the folders is neither read nor written, and the tool returns `outside-allowed-dirs`. The server does not tell whether the file exists.
- Include the CSDB folders and the folders where you read and write data modules. The example above lists the project folder that contains the CSDB.
- `specDir` and `csdbDirs` written in the config file or the environment are not checked. `csdbDirs` given as a tool argument is checked.
- `reportPath` of `verify_csdb` (the file the report is written to) is checked too.
- Entries that do not exist and relative paths are not used (in the config file, paths starting with `~/` and paths relative to the folder of the config file are accepted). When no entry is usable, every path argument is refused.
- The config file is read again on every call, so the server does not need to be restarted after you add the setting.

### Configuration example for Claude Desktop / Claude Code

```json
{
  "mcpServers": {
    "s1000d-verify": {
      "command": "npx",
      "args": ["-y", "@shuji-bonji/s1000d-verify-mcp"],
      "env": {
        "S1000D_SPEC_DIR": "/path/to/s1000d/issue-7",
        "S1000D_CSDB_DIR": "/path/to/your/csdb"
      }
    }
  }
}
```

### Running over HTTP (embedding in a product)

The default is stdio. With `--http` the server starts over Streamable HTTP, so a CSDB product's server or a web application can call it over HTTP (the embedding foundation of stage 2.5).

```sh
npx -y @shuji-bonji/s1000d-verify-mcp --http                      # http://127.0.0.1:3000/mcp
npx -y @shuji-bonji/s1000d-verify-mcp --http --port 3102 --path /verify
```

| Argument | Default | Meaning |
|---|---|---|
| `--host` | `127.0.0.1` | Address to bind to |
| `--port` | `3000` | Port; `0` picks a free port |
| `--path` | `/mcp` | Path of the MCP endpoint. `GET /healthz` returns the name and version |
| `--allowed-host` | (see below) | Host names allowed in the `Host` header; comma-separated or repeated |
| `--allowed-origin` | (see below) | Host names allowed in the `Origin` header |

When `--host` is a loopback address (`127.0.0.1` / `::1` / `localhost`), `Host` and `Origin` are limited to localhost names (DNS rebinding protection). When bound to any other address they are not checked, so put the server behind the product's reverse proxy or authentication. Authentication, authorization and multi-tenancy are not part of this server. Environment variables and the config file work the same as with stdio.

When `--host` is not a loopback address (for example `0.0.0.0`), the environment variable `S1000D_HTTP_TOKEN` is required; without it the server does not start. When the token is set, requests to `/mcp` must carry `Authorization: Bearer <token>` whatever the address, and get 401 otherwise (`/healthz` answers without authentication, with the name and version only).

## How it works

All validation logic lives in the shared library [`@shuji-bonji/s1000d-core`](https://www.npmjs.com/package/@shuji-bonji/s1000d-core); this server holds only the interpretation of arguments and the shape of the responses. XSD validation uses `libxml2-wasm` (the WebAssembly build of libxml2), and each XSD is compiled once and reused, so the 106 official samples of Issue 7 are validated in under 0.5 seconds. The BREX check calls the same functions as `s1000d-brex-mcp`, so the results of the two servers match.

## Development

```sh
npm install
npm test            # runs with self-made test data only
npm run test:spec   # uses the distribution you obtained (set the location with S1000D_SPEC_DIR; default ../../specs/s1000d/issue-7)
npm run build && S1000D_SPEC_DIR=/path/to/issue-7 npm start   # starts over stdio
```

## License

MIT. S1000D® is a registered trademark of ASD. This software is not affiliated with ASD and does not include the specification, schemas or official samples.
