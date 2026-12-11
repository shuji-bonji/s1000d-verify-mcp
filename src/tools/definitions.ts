/**
 * ツール定義（入力スキーマ）。実装は handlers.ts。
 * すべてのツールは additionalProperties: false を持ち、未知の引数は SDK の入力検証で弾かれる。
 */
import type { JsonSchemaType, Tool } from '@modelcontextprotocol/server';

export type ToolDefinition = Omit<Tool, 'inputSchema'> & { inputSchema: JsonSchemaType };

const pathParam = {
  type: 'string',
  description:
    'File path of the data module (or PM) to check: absolute, or relative to a CSDB folder or an input folder (S1000D_INPUT_DIRS). It must be inside one of them.',
} as const;
const xmlParam = {
  type: 'string',
  description: 'The document as an XML string (alternative to path; max 5 MB).',
} as const;
/**
 * 0.20.0 で廃止した引数。スキーマに残すのは、渡されたときに SDK の入力検証ではなく "argument-removed" で、
 * 代わりの設定を返すため（server.ts）
 */
const csdbDirsParam = {
  deprecated: true,
  description:
    'REMOVED in 0.20.0 — do not pass. The CSDB is set when the server starts (S1000D_CSDB_DIR or "csdbDirs" in ~/.config/s1000d-stack/config.json); passing this returns the error "argument-removed".',
} as const;
const skipParam = {
  type: 'array',
  items: { type: 'string', enum: ['schema', 'brex', 'references'] },
  description: 'Steps to skip. Skipped steps are reported with state "not-run".',
} as const;

export const tools: ToolDefinition[] = [
  {
    name: 'verify_data_module',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description:
      'Verify one S1000D data module: well-formedness, XML schema (XSD) validation against the user\'s own S1000D schemas (S1000D_SPEC_DIR), BREX checks along the brexDmRef chain, and reference resolution (dmRef, pmRef, ICN entities, internalRef, applicRefId). Returns a "verification" status (the same VerificationStatus that s1000d-reader-mcp embeds) plus the details of each step. Does NOT decide S1000D conformance.',
    inputSchema: {
      type: 'object',
      properties: {
        path: pathParam,
        xml: xmlParam,
        csdbDirs: csdbDirsParam,
        skip: skipParam,
        maxSchemaErrors: {
          type: 'number',
          description:
            'Cap on XSD errors returned (default 100). The total count is always reported.',
          default: 100,
        },
        maxViolationsPerLayer: {
          type: 'number',
          description: 'Cap on BREX violations returned per layer (default 200).',
          default: 200,
        },
        maxUnresolvedRefs: {
          type: 'number',
          description: 'Cap on unresolved references returned (default 200).',
          default: 200,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'validate_schema',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description:
      'Validate one document against the S1000D XML schema (XSD) named by its xsi:noNamespaceSchemaLocation. The XSD is taken from the xml_schema_flat/ folder found under S1000D_SPEC_DIR (the issue is read from brex.xsd there). Errors are libxml2 messages with line/column. Only the XSD of the same issue as the document is used. When no XSD of that issue is available — including when only the schemas of another issue are present — validation is not run and the result is schema-not-found with a reason; schema.missingIssue {needed, found} then names the issue whose distribution is missing.',
    inputSchema: {
      type: 'object',
      properties: {
        path: pathParam,
        xml: xmlParam,
        issue: {
          type: 'string',
          description:
            'S1000D issue of the XSD to validate against (e.g. "7", "4.2", or a patch such as "4.0.2" or "4.1.A"; a patch is a different issue from the issue it patches). Default: the issue in the schemaLocation URL of the document. Pass it only when the user asks to validate against another issue on purpose; the result then says nothing about the issue the document itself declares.',
        },
        maxErrors: {
          type: 'number',
          description: 'Cap on errors returned (default 100).',
          default: 100,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'check_references',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description:
      'List the references of one document and whether each target exists: dmRef (all contexts: brexDmRef, applicCrossRefTableRef, pmEntry, body), pmRef, ICN (graphic/@infoEntityIdent via the DOCTYPE ENTITY declaration to a file), internalRef (ids in the same document) and applicRefId (applic ids or referencedApplicGroupRef/applicRef). Unresolved references carry a reason (not-found, no-entity-declaration, file-not-found, no-such-id, no-csdb). dmRef to modelIdentCode "S1000D" point to the specification itself and are listed separately.',
    inputSchema: {
      type: 'object',
      properties: {
        path: pathParam,
        xml: xmlParam,
        csdbDirs: csdbDirsParam,
        kinds: {
          type: 'array',
          items: { type: 'string', enum: ['dmRef', 'pmRef', 'icn', 'internalRef', 'applicRef'] },
          description: 'Reference kinds to report (default: all).',
        },
        includeResolved: {
          type: 'boolean',
          description:
            'Also list resolved references with the file they resolve to (default false; counts are always returned).',
          default: false,
        },
        maxItems: {
          type: 'number',
          description: 'Cap on listed references (default 200).',
          default: 200,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verify_csdb',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    description:
      'Verify every CSDB object (data modules by default; optionally publication modules etc.) in the CSDB set when the server starts (S1000D_CSDB_DIR), and return one VerificationStatus per object plus totals (valid / XSD errors / BREX violations / unresolved references / unreadable). Use offset/limit to page. Pass reportFile to also write the full JSON report to a file in the report folder (S1000D_REPORT_DIR).',
    inputSchema: {
      type: 'object',
      properties: {
        csdbDirs: csdbDirsParam,
        include: {
          type: 'array',
          items: { type: 'string', enum: ['dm', 'dme', 'pm', 'dml', 'ddn', 'imf', 'upf'] },
          description: 'Object kinds to verify (default: dm and pm).',
        },
        skip: skipParam,
        offset: {
          type: 'number',
          description: 'Index of the first object (default 0).',
          default: 0,
        },
        limit: {
          type: 'number',
          description: 'Objects per call (default 100, max 1000).',
          default: 100,
        },
        reportFile: {
          type: 'string',
          description:
            'If given, the full report (all details) is also written to this JSON file, and the response keeps only the statuses. A path relative to the report folder set when the server starts (S1000D_REPORT_DIR or "reportDir" in the config file), such as "csdb-verify.json" or "2026-12-12/csdb-verify.json": letters, digits, ".", "_", "-" and "/" only, ending in .json. Missing subfolders are created. Without a report folder this is refused with "report-dir-not-set".',
        },
        overwrite: {
          type: 'boolean',
          description:
            'Replace reportFile if it already exists (default false: an existing file is refused with "report-exists").',
          default: false,
        },
        reportPath: {
          deprecated: true,
          description:
            'REMOVED in 0.20.0 — do not pass. Use reportFile (a path relative to the report folder); passing this returns the error "argument-removed".',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'suggest_fixes',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description:
      'Verify one data module (same steps as verify_data_module) and return fix candidates for each finding: XSD errors (values and elements from the libxml2 message or from the XSD definitions), BREX violations (the rule\'s allowed values with their descriptions; remove / add for forbidden / missing; allowed notations), unresolved references (similar DMCs in the CSDB, the issue present in the CSDB, ICN files that differ only in the extension, similar ids) and, when "product" is given, applicability that cannot be decided because the product lacks a value (values from the ACT, CCT and PCT). Every candidate is decided by the server; each fix has a confidence (exact / several / none) and the source of its candidates. Does NOT apply any fix.',
    inputSchema: {
      type: 'object',
      properties: {
        path: pathParam,
        xml: xmlParam,
        csdbDirs: csdbDirsParam,
        skip: skipParam,
        product: {
          type: 'object',
          description:
            'The product to evaluate applicability against. If given, applicability that is undetermined because the product lacks a value is reported with candidate values. Omit it to skip applicability.',
          properties: {
            attributes: {
              type: 'object',
              additionalProperties: { type: 'string' },
              description: 'ACT productAttribute id → value.',
            },
            conditions: {
              type: 'object',
              additionalProperties: { type: 'string' },
              description: 'CCT cond id → value.',
            },
          },
          additionalProperties: false,
        },
        includeSpecificationReferences: {
          type: 'boolean',
          description:
            'Also list fixes for dmRef to the S1000D specification itself (modelIdentCode "S1000D"). They are never in a CSDB, are not errors and carry no candidate (default false; the count is always returned).',
          default: false,
        },
        maxFixes: {
          type: 'number',
          description: 'Cap on fixes returned (default 200). The total count is always reported.',
          default: 200,
        },
        maxCandidates: {
          type: 'number',
          description:
            'Cap on candidates per fix (default 20). A fix that was cut carries candidateCount.',
          default: 20,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'reconcile_dml',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description:
      'Reconcile a data module list (DML) or a data dispatch note (DDN) with the CSDB. For each DML entry (dmRef / pmRef / infoEntityRef / dmlRef) or DDN delivery item (dispatchFileName) it reports found / issue-mismatch (the object exists but not the issue the list names; the latest issue in the CSDB is given) / not-found / not-checked (commentRef), plus the data modules and publication modules that are in the CSDB but not listed in the DML (notListed, each with the issue of the file as issueInfo; limited to the model identification codes that appear in the DML). Pass path or xml of one DML or DDN; omit both to reconcile every DML and DDN found in the CSDB folders. The values of dmlType / dmlEntryType / issueType are returned as in the XSD enumerations, without interpretation.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'File path of the DML or DDN. Omit path and xml to reconcile every DML and DDN in the CSDB.',
        },
        xml: {
          type: 'string',
          description: 'The DML or DDN as an XML string (alternative to path; max 5 MB).',
        },
        csdbDirs: csdbDirsParam,
        includeFound: {
          type: 'boolean',
          description:
            'Also list the entries whose state is "found" (default false: only issue-mismatch / not-found / not-checked are listed; counts always cover everything).',
        },
        includeNotListed: {
          type: 'boolean',
          description: 'Report CSDB objects that the DML does not list (default true).',
        },
        maxItems: {
          type: 'integer',
          description:
            'Maximum entries and notListed objects to return per list (default 200, max 5000).',
        },
      },
    },
  },
  {
    name: 'list_schemas',
    annotations: { readOnlyHint: true, openWorldHint: false },
    description:
      'Show which S1000D XML schema folders (xml_schema_flat/ containing brex.xsd) were found under S1000D_SPEC_DIR, with the issue read from brex.xsd and the schema names available. Use it to diagnose schema-not-found results, and to confirm that the schemas of a missing issue are found after the user has added that distribution.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];
