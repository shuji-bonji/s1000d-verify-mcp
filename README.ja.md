# @shuji-bonji/s1000d-verify-mcp

[English](./README.md) | **日本語**

S1000D® のデータモジュールを LLM が「どこまで確認済みか」を根拠付きで知るための MCP サーバーです。XML スキーマ（XSD）による検証、BREX（Business Rules Exchange）への照合、参照（`dmRef`・`pmRef`・ICN・`internalRef`・`applicRefId`）の解決の 3 つを行い、結果を 1 つの検証状態（`verification`）にまとめて返します。この検証状態は `s1000d-reader-mcp` が本文の応答に埋め込むものと同じ形です。

> [!IMPORTANT]
> このサーバーは ASD（Aerospace, Security and Defence Industries Association of Europe）とは無関係の個人プロジェクトです。S1000D® は ASD の登録商標です。
> S1000D の仕様書・XML スキーマ・既定 BREX・公式サンプルは、利用条件により再配布できないため、このパッケージには含まれていません。XSD 検証と既定 BREX への照合を行うには、利用者ご自身で [s1000d.org](https://s1000d.org/) から配布物を入手し、展開したフォルダーを環境変数 `S1000D_SPEC_DIR` で指定してください。

## できること

| ツール | 内容 |
|---|---|
| `verify_data_module` | データモジュール 1 件を、整形式 → XSD → BREX の連鎖 → 参照の順に検証し、`verification`（検証状態）と各工程の詳細（XSD 違反の行番号、BREX 違反の箇所、未解決の参照と理由）を返します。`verification.target` には、検証した文書の識別が入ります。データモジュールは `dmCode`、それ以外は `pmCode`・`commentCode`・`dmlCode`・`ddnCode`・`updateCode`・`imfCode`・`scormContentPackageCode` のどれかで、発行番号は `issueInfo` です |
| `validate_schema` | XSD 検証だけを行います。使う XSD は `xsi:noNamespaceSchemaLocation` のファイル名で決め、`S1000D_SPEC_DIR` の下の `xml_schema_flat/` から探します。版は `brex.xsd` 冒頭の `Issue number:` から読みます。文書の版と違う版の XSD は使いません |
| `check_references` | 参照を 5 種類（`dmRef` / `pmRef` / ICN / `internalRef` / `applicRefId`）集め、参照先の有無を理由付きで返します。仕様書の章への `dmRef`（モデル識別コード `S1000D`）は参照切れではないので別枠にします |
| `verify_csdb` | フォルダーの中の CSDB オブジェクト（既定は DMC と PMC）をまとめて検証し、1 件ごとの検証状態と件数の集計を返します。`offset` / `limit` で分けて読み、`reportFile`（`S1000D_REPORT_DIR` の中のファイル名）で詳細を JSON に書き出せます |
| `suggest_fixes` | `verify_data_module` と同じ検証を行い、違反ごとに直し方の候補を返します。候補はサーバーが決め、出どころ（BREX のルール ID、XSD の定義、CSDB、文書内の id、ACT・CCT・PCT）と確からしさ（`exact` / `several` / `none`）を付けます。`product` を渡すと、製品の値が足りず判定できない適用性にも、与える値の候補を付けます。修正の適用はしません |
| `reconcile_dml` | データモジュールリスト（DML）か納入票（DDN）を CSDB と照合します。DML の各行（`dmRef` / `pmRef` / `infoEntityRef` / `dmlRef`）と DDN の各納入物（`dispatchFileName`）について、`found` / `issue-mismatch`（対象はあるが指定の版が無い。CSDB にある最新の版を添える）/ `not-found` / `not-checked`（`commentRef`）を返し、CSDB にあるのに DML に載っていない DM・PM（`notListed`）も返します。`path` も `xml` も省くと、CSDB にある DML・DDN をすべて照合します。`dmlType` / `dmlEntryType` / `issueType` は解釈しません |
| `list_schemas` | `S1000D_SPEC_DIR` の下で見つかった `xml_schema_flat/` の一覧（版、XSD の数、スキーマ名）を返します。`schema-not-found` の原因を調べるのに使います |

### 検証状態（`verification`）

| 項目 | 値 | 意味 |
|---|---|---|
| `schema.state` | `valid` / `invalid` / `schema-not-found` / `not-run` | XSD を見つけて検証し違反 0 / 違反あり / 文書の版の XSD が見つからず検証していない（`reason` に理由、版が違うときは `missingIssue` に足りない版）/ `skip` で省いた |
| `brex.state` | `passed` / `violations` / `incomplete` / `not-run` | すべての層で違反 0 / 違反あり / 未解決の BREX か評価できないルールがある / 省いた、または照合した層が無い（文書に `brexDmRef` が無い。`noBrexDmRef` が `optional`（IMF）か `not-in-schema`（Issue 4.0 系のデータモジュール以外）なら、無いことは誤りではない） |
| `references.state` | `resolved` / `unresolved` / `not-run` | 未解決 0 / 未解決あり / 省いた |

`schema-not-found` は `valid` ではありません。XSD 検証が行われなかったことを表します。

### 文書の版と違う版の XSD では検証しません

検証に使う XSD は、文書の版（`xsi:noNamespaceSchemaLocation` の `S1000D_<版>`）と同じ版のものだけです。Issue 4.0 の文書に対して Issue 7 の配布物しか置かれていないときは、検証せずに次のように返します。Issue 4.0 の文書が Issue 7 の XSD に通っても、Issue 4.0 に沿っていることは分からないためです。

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

`missingIssue.needed` の版の配布物を置くと、検証できます。

1. [S1000D Downloads](https://users.s1000d.org/)（[s1000d.org](https://s1000d.org/) からリンクされています）で、その版の配布物を入手します。
2. 配布物の中の「XML Schema Package」の zip を、`S1000D_SPEC_DIR` の下のフォルダーに展開します。複数の版を並べて置けます。版はフォルダー名ではなく `brex.xsd` から読みます。
3. `list_schemas` で、その版が一覧に出ることを確かめます。
4. もう一度検証します。

同じ手順を、応答の `_notes` にも書きます。`verify_csdb` は、足りない版ごとの文書の数を `missingSchemaIssues`（例: `[{ "needed": "4.0", "objects": 12 }]`）と `totals.schemaIssueMismatch` で返します。

> [!NOTE]
> 文書の版か XSD の版が読めず、比べられないときは、1 つだけある XSD で検証し、`schema.issueNotCompared`（`document` / `schema` / `both`）を付けます。使った XSD が文書の版のものかどうかは、確かめられていません。

## できないこと

> [!WARNING]
> - **S1000D への準拠を判定しません。** `schema: valid` と `brex: passed` は「XSD と、機械で検査できる BREX のルールに誤りが無かった」ことだけを意味します。`nonContextRules`（文章で書かれた取り決め）は `manualChecks` として返し、判断は人が行います。プロジェクトのビジネスルール文書はどのツールの対象でもありません。
> - BREX のルールの説明や値の意味は返しません。それは `s1000d-brex-mcp` の `explain_brex` / `lookup_value` の仕事です。重大度コード（`brsl01`〜`brsl99`）はそのまま返します。
> - 適用性（どの製品に当てはまるか）は判定しません。`check_references` は `applicRefId` の参照先があるかだけを見ます。判定は `s1000d-reader-mcp` が行います。例外は `product` を渡した `suggest_fixes` で、製品の値が足りず判定できない適用性だけを報告します。
> - 修正を文書に当てません。`suggest_fixes` は候補を返すだけです。LLM には候補の中から選ばせ、`confidence` が `none` のときは利用者に聞かせてください（`instructions` にも書いてあります）。
> - DML の値（`dmlType` / `dmlEntryType` / `issueType`）を解釈しません。`reconcile_dml` は識別子と版を照合するだけで、載っているオブジェクトの中身は検証しません（中身は `verify_csdb`）。

> [!NOTE]
> XSD に違反した文書では、要素の位置が仕様と違う可能性があるため、BREX の違反が誤って出たり隠れたりします。`schema.state` が `invalid` のときは BREX の結果を参考程度に読んでください（応答の `_notes` にも書きます）。

## 設定

| 環境変数 | 内容 |
|---|---|
| `S1000D_SPEC_DIR` | 利用者が入手した S1000D の配布物を展開したフォルダー。XSD（`xml_schema_flat/`。内側の「XML Schema Package」の zip を展開しておく）と既定 BREX（`DMC-S1000D-*-04-10-0301-00A-022A-D_*.XML`）をこの下から探します。データ辞書の中にある XSD の写しは使いません（import が絶対 URL で、オフラインでは解決できないため） |
| `S1000D_CSDB_DIR` | プロジェクトのデータモジュールが置かれたフォルダー。`:`（Windows は `;`）区切りで複数指定できます。参照先の DM・PM・ICN ファイルと、連鎖の途中の BREX をここから探します |
| `S1000D_INPUT_DIRS` | 入力の置き場所。CSDB の外で、ツールに読ませてよいファイルを置くフォルダー（`path`）。読むだけです。`:`（Windows は `;`）で区切って複数指定できます。設定ファイルの `inputDirs` でも指定できます |
| `S1000D_REPORT_DIR` | `verify_csdb` がレポートを書くフォルダー（`reportFile` はこの中のファイル名）。設定ファイルの `reportDir` でも指定できます |
| `S1000D_HTTP_TOKEN` | `--http` で起動したときに求めるトークン（16 文字以上）。設定すると、MCP のエンドポイントへの要求に `Authorization: Bearer <トークン>` を求めます。`--host` をループバック以外にするときは必須です |

フォルダーを渡すツールの引数はありません。CSDB と入力の置き場所は、ここ（か設定ファイル）だけで決まります。0.20.0 以降、`csdbDirs`・`reportPath` を渡すと `argument-removed` を返します。パスの引数（`path`）は、絶対パスか、入力の置き場所・CSDB を基準にした相対パス（例 `dm/DMC-….XML`）で渡し、そのどちらかの中に限ります。どちらも設定していないときは、パスを伴う呼び出しを `locations-not-set` で断り、起動時と instructions の先頭で知らせます（`xml` で渡す呼び出しは動きます）。存在しない CSDB のフォルダーは使わず、応答の `_notes` で知らせます。入力の置き場所の中を一覧・検索するツールはありません。LLM は、利用者が伝えたパスや、マニュアルに書かれたパスを使います。

### 誤りの返し方

呼び出し側が引数を直せば済む誤りは、ツールの失敗（`isError`）にせず、s1000d-writer-mcp と同じ形で返します。

```json
{ "error": { "code": "file-not-found", "path": "/path", "detail": "File not found: /path/to/DMC-….XML" } }
```

| `code` | 起きること |
|---|---|
| `file-not-found` | 引数のパスにファイルが無い |
| `report-dir-not-set` / `invalid-report-file` / `report-exists` | `reportFile` に書けない。レポートの出力先が未設定 / 名前が `.json` で終わる相対パスでない / 同じ名前のファイルがある（`overwrite: true` で上書き） |
| `no-csdb` | CSDB のフォルダーが 1 つも無い（`S1000D_CSDB_DIR` か設定ファイルの `csdbDirs` を設定する） |
| `locations-not-set` / `outside-locations` / `ambiguous-path` | パスの引数を使えない。場所が未設定 / CSDB と入力の置き場所の外 / 相対パスが 2 か所以上で見つかった（`candidates`） |
| `argument-removed` | 廃止した引数（`csdbDirs`・`reportPath`）を渡した |
| `input-error` | 引数の形が違う、または必要な引数が無い |

`path` は直す引数の場所（`/path`、`/fromPath` など）です。ファイルのパスではありません。

### 設定ファイル（Claude Desktop の plugin など、環境変数が渡らないとき）

`S1000D_SPEC_DIR` / `S1000D_CSDB_DIR` が無いときは、設定ファイル `~/.config/s1000d-stack/config.json`（`XDG_CONFIG_HOME` があればその下、`S1000D_CONFIG` で場所を変更可）を読みます。Claude Desktop は、plugin で入れたサーバーに環境変数を渡さず、plugin の `env` に書いた `${VAR}` も置き換えません。plugin で入れたときは、こちらに書いてください。

```json
{
  "specDir": "/path/to/s1000d/issue-7",
  "csdbDirs": ["/path/to/your/csdb"]
}
```

環境変数があれば、そちらが優先します。`~/` で始まるパスも使えます。設定ファイルは呼び出しのたびに読み直すので、書き換えたあとにサーバーを再起動する必要はありません。

#### 読み書きする場所（`csdbDirs`・`inputDirs`・`reportDir`）

場所は目的ごとに、起動時の設定（環境変数か設定ファイル）で決めます。ツールの引数では渡しません。

```json
{
  "specDir": "/path/to/s1000d/issue-7",
  "csdbDirs": ["/path/to/project/csdb"],
  "inputDirs": ["/path/to/project/input"],
  "reportDir": "/path/to/project/reports"
}
```

| 場所 | 環境変数 | 設定ファイル | 使い道 |
|---|---|---|---|
| CSDB | `S1000D_CSDB_DIR` | `csdbDirs` | 読み書き。1 件目が writer の書き込み先 |
| 入力の置き場所 | `S1000D_INPUT_DIRS` | `inputDirs` | 読むだけ。CSDB の外に置いた下書き・マニュアル・素材・DM の写しなど |
| レポートの出力先 | `S1000D_REPORT_DIR` | `reportDir` | s1000d-verify-mcp の `verify_csdb` のレポート（`reportFile` はこの中のファイル名。サブフォルダーはサーバーが作る） |

- パスの引数は、シンボリックリンクを解いた実際の場所で比べます。CSDB と入力の置き場所の外は、読みも書きもせず（`outside-locations`）、ファイルの有無も知らせません。名前の前半だけが同じ隣のフォルダーは外です。
- 相対パスは、入力の置き場所、次に CSDB を基準に解きます。2 か所以上で見つかったときは `ambiguous-path`（`candidates` 付き）で断ります。絶対パスで渡してください。
- CSDB も入力の置き場所も設定していないときは、パスを伴う呼び出しをすべて断ります（`locations-not-set`）。これまでの「`allowedDirs` を書かなければ制限しない」動きは無くなりました。
- `S1000D_ALLOWED_DIRS` と `allowedDirs` は読みません。残っていると、起動時と instructions で知らせます。消して、上の場所を設定してください。
- 設定ファイルの相対パスは、設定ファイルのあるフォルダーを基準に解きます。設定ファイルは呼び出しのたびに読み直します。起動時の告知を見直すときは、クライアントを起動し直してください。

### Claude Desktop / Claude Code の設定例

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

### HTTP で起動する（製品への組み込み）

既定は stdio です。`--http` を付けると Streamable HTTP で起動し、CSDB 製品のサーバーや Web アプリから HTTP で呼べます（段階 2.5 の組み込み基盤）。

```sh
npx -y @shuji-bonji/s1000d-verify-mcp --http                      # http://127.0.0.1:3000/mcp
npx -y @shuji-bonji/s1000d-verify-mcp --http --port 3102 --path /verify
```

| 引数 | 既定 | 内容 |
|---|---|---|
| `--host` | `127.0.0.1` | 束縛するアドレス |
| `--port` | `3000` | ポート。`0` で空いているポート |
| `--path` | `/mcp` | MCP のエンドポイントのパス。`GET /healthz` は名前と版を返します |
| `--allowed-host` | （下記） | `Host` ヘッダーに許すホスト名。カンマ区切りか複数回 |
| `--allowed-origin` | （下記） | `Origin` ヘッダーに許すホスト名 |

`--host` が loopback（`127.0.0.1` / `::1` / `localhost`）のときは、`Host` と `Origin` を localhost 系に限ります（DNS rebinding 対策）。それ以外のアドレスに束縛したときは検査しないので、製品側のリバースプロキシや認証の後ろに置いてください。認証・権限・マルチテナントはこのサーバーでは持ちません。環境変数と設定ファイルの扱いは stdio と同じです。

`--host` をループバック以外（`0.0.0.0` など）にするときは、環境変数 `S1000D_HTTP_TOKEN` が必須です。無ければ起動しません。トークンを設定すると、束縛するアドレスによらず、`/mcp` への要求に `Authorization: Bearer <トークン>` を求め、一致しなければ 401 を返します（`/healthz` は認証なしで名前と版だけを返します）。

## 仕組み

検証の処理はすべて共有ライブラリ [`@shuji-bonji/s1000d-core`](https://www.npmjs.com/package/@shuji-bonji/s1000d-core) にあり、このサーバーは引数の解釈と応答の形だけを持ちます。XSD 検証は `libxml2-wasm`（libxml2 の WebAssembly 版）で、XSD ごとに 1 回コンパイルして使い回すため、Issue 7 の公式サンプル 106 件を 0.5 秒以内で検証できます。BREX の照合は `s1000d-brex-mcp` と同じ関数を呼ぶので、2 つのサーバーの結果は一致します。

## 開発

```sh
npm install
npm test            # 自作のテストデータだけで動く
npm run test:spec   # 利用者が入手した配布物を使う（S1000D_SPEC_DIR で場所を指定。既定 ../../specs/s1000d/issue-7）
npm run build && S1000D_SPEC_DIR=/path/to/issue-7 npm start   # stdio で起動
```

## ライセンス

MIT。S1000D® は ASD の登録商標です。このソフトウェアは ASD とは無関係で、仕様書・スキーマ・公式サンプルを含みません。
