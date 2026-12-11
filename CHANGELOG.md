# Changelog

## 0.20.0 (2026-12-12)

場所の設定を目的ごとに分けた `@shuji-bonji/s1000d-core` 0.32.0 に合わせました。依存を `^0.32.0` に上げました。**破壊的な変更です。**

- ツールの引数 `csdbDirs` と、`verify_csdb` の `reportPath` を廃止しました。渡すと `argument-removed` を返します（何も読み書きしません）。
- `verify_csdb` のレポートは、`reportFile`（レポートの出力先 `S1000D_REPORT_DIR`・`reportDir` の中のファイル名。サブフォルダー可。例 `2026-12-12/csdb.json`）に書きます。サブフォルダーはサーバーが作ります。同じ名前のファイルがあれば、検証を始める前に `report-exists` で断ります。上書きは `overwrite: true` のときだけです。応答の `reportPath` には、書いたファイルの絶対パスが入ります。出力先が未設定なら `report-dir-not-set`、ファイル名の形が違えば `invalid-report-file` です。
- `path`（と `reconcile_dml` などのパスの引数）は、入力の置き場所か CSDB の中に限ります。相対パスはその中を基準に解きます。外は `outside-locations`、未設定は `locations-not-set` です。
- 場所を設定していないときは、起動時の標準エラーと instructions の先頭で知らせます。
- `annotations` を付けました。`verify_csdb` はレポートを書くので `readOnlyHint: false`・`destructiveHint: true`、ほかは `readOnlyHint: true` です。
- `src/allowed-dirs.test.ts` を `src/locations.test.ts` に置き換えました。

### 移行の手順

1. CSDB を設定します。環境変数 `S1000D_CSDB_DIR`、または設定ファイル `~/.config/s1000d-stack/config.json` の `"csdbDirs": ["/absolute/csdb"]`。ツールの引数 `csdbDirs` に渡していたフォルダーを、ここに書きます。
2. CSDB の外のファイル（下書きの JSON・マニュアル・素材・レビューを頼まれた DM の写しなど）をツールに読ませるなら、入力の置き場所を設定します。`S1000D_INPUT_DIRS`（OS のパスの区切り文字で区切る）、または `"inputDirs": [...]`。読むだけの場所で、writer はここへ書き戻しません。
3. verify の `verify_csdb` でレポートをファイルに書き出すなら、レポートの出力先を設定します。`S1000D_REPORT_DIR`、または `"reportDir": "/absolute/reports"`。引数は `reportPath`（パス）から `reportFile`（出力先の中のファイル名。例 `2026-12-12/csdb.json`）に変わります。
4. `S1000D_ALLOWED_DIRS` と設定ファイルの `allowedDirs` を消します。もう読みません（残っていると、起動時と instructions の先頭で知らせます）。
5. MCP クライアントを起動し直します。

設定ファイルの相対パスは、設定ファイルのあるフォルダーを基準に解きます。環境変数と設定ファイルの両方にあれば、環境変数が勝ちます。

## 0.19.0 (2026-12-11)

依存の `@shuji-bonji/s1000d-core` を `^0.31.0` に上げました。

- `--http` で起動したとき、環境変数 `S1000D_HTTP_TOKEN`（16 文字以上）があれば、`/mcp` への要求に `Authorization: Bearer <トークン>` を求めます。`--host` をループバック以外にするときはトークンが必須で、無ければ起動しません。これまでは、ループバック以外に束縛すると `Host`・`Origin` の検査も外れ、認証なしで全ツールを呼べました。
- 環境変数 `S1000D_ALLOWED_DIRS`（または設定ファイルの `allowedDirs`）を設定したとき、ツールの引数のパス（`path`・`csdbDirs`・`reportPath`）は、実際のパスがそのフォルダーの中に無ければ、読み書きせずに `{"error": {"code": "outside-allowed-dirs", "path": "/<引数>", "reason": "OUTSIDE_ALLOWED_DIRS", "allowedDirs": [...]}}` を返します。設定しないときは今までどおりで、起動時の標準エラーに 1 行で知らせます。
- XML でないファイルを `path` に渡したとき、誤りの文（`not well-formed: …`）にファイルの中身が入らないようにしました（core 0.31.0）。これまでは、最初の `<` より前の文字列がそのまま入っていました。
- `reportPath` は、検証を始める前に確かめます。
- `src/allowed-dirs.test.ts` と、`src/http.test.ts` の認証の 3 件を足しました。

## 0.18.0 (2026-12-04)

`target` に、DML・DDN・データ更新ファイル（UPF）・ICN メタデータファイル（IMF）・SCORM コンテンツパッケージの識別が入るようになりました（[shuji-bonji/s1000d-stack#41](https://github.com/shuji-bonji/s1000d-stack/issues/41)、D-51）。依存の `@shuji-bonji/s1000d-core` を `^0.30.0` に上げました。

これまで、これらの文書の `target` は、`path`・`schemaName`・`issue` だけでした。XML を文字列で渡すと `path` も無く、どの文書の結果かを応答から読み取れませんでした。

欄が増えるだけで、いまある欄の値は変わりません。

- `verification.target`（`verify_data_module`・`suggest_fixes`・`verify_csdb`・`validate_schema` の `target`）に、文書の種類ごとのコードが入ります。`dmCode`・`pmCode`・`commentCode` と同じく、属性のオブジェクトです。
  - `dmlCode`・`ddnCode`・`updateCode`（`objectIdentCode` と、`dmCode` と同じ 11 個の属性）・`scormContentPackageCode`
  - `imfCode` は文字列です。`imfCode/@imfIdentIcn` に書かれた値のまま返します。
- `verification.target.issueInfo` が、DML・UPF・IMF・SCORM コンテンツパッケージでも入ります。DDN と comment は、識別に `issueInfo` がありません。
- `verify_data_module` の `brex.target` にも、同じコードと `issueInfo` が入ります。`issueInfo` は、データモジュールとパブリケーションモジュールでも入ります。
- `check_references` の `target` が、`verification.target` と同じ識別を返すようになりました。これまでは `dmCode` だけで、パブリケーションモジュールと comment でもコードが入らず、発行番号はどの文書でも入っていませんでした。
- コードは、ファイル名ではなく、文書の識別の要素から読みます。コードの要素が無い、または属性が欠けている文書では、その欄を付けません。

### テスト

- 自作のテストを 2 件足しました（`src/server.test.ts`）。

## 0.17.0 (2026-12-03)

データモジュール・パブリケーションモジュール・コメント以外の文書も、状態部の `brexDmRef` を読んで BREX に照合します（[shuji-bonji/s1000d-stack#39](https://github.com/shuji-bonji/s1000d-stack/issues/39)、D-50）。依存の `@shuji-bonji/s1000d-core` を `^0.29.0` に上げました。コードの変更は、依存の更新だけです。

> [!IMPORTANT]
> 既存の結果が変わります。
>
> - **DML・DDN・データ更新ファイル（UPF）・ICN メタデータファイル（IMF）・SCORM コンテンツパッケージで、`brexDmRef` を持つ文書。** これまでは、状態部の `brexDmRef` を読んでおらず、`brex.state` は `not-run`（理由は `no brexDmRef in the document and no BREX layer was given`）でした。これからは、データモジュールと同じように連鎖をたどって照合し、`passed`・`violations`・`incomplete` のどれかになります。
> - `verify_csdb` の `totals.brexPassed`・`brexViolations`・`brexIncomplete` に、これらの文書が数えられるようになります。
> - `verify_data_module` の `brex.passed`（`detail` の側）は、照合した層が 1 つも無いとき、`true` から `false` になります。`verification.brex.state` は、これまでどおり `not-run` です。

- **`brexDmRef` の無い文書の `not-run`。** `verification.brex` に `noBrexDmRef` が増えます。`brex.state` が `not-run` で、文書に `brexDmRef` が無かったときだけ付きます。
  - `optional`: IMF。XSD は、`imfStatus` の `brexDmRef` を省くことを認めています。誤りではありません。
  - `not-in-schema`: Issue 4.0 系の、データモジュール以外の文書。XSD に `brexDmRef` を置く場所がありません。誤りではありません。
  - `missing`: それ以外。XSD は `brexDmRef` を求めています。
- `brex.reason` は、`optional` と `not-in-schema` のとき、`brexDmRef` が無いことが誤りではないと分かる文を続けます。文の先頭は、これまでと同じ `no brexDmRef in the document and no BREX layer was given` です。
- `brexDmRef` の無い IMF は、既定 BREX に照合しません。どの BREX に従うかはプロジェクトの決定です。

## 0.16.0 (2026-12-02)

`brexDmRef` に発行番号（`issueInfo`）が書かれているとき、その発行番号の BREX で照合します（[shuji-bonji/s1000d-stack#37](https://github.com/shuji-bonji/s1000d-stack/issues/37)、D-48）。発行番号は、S1000D の版（Issue）ではなく、BREX のデータモジュール自身の版です。依存の `@shuji-bonji/s1000d-core` を `^0.28.0` に上げました。

> [!IMPORTANT]
> 既存の結果が変わります。
>
> - **`brexDmRef` が、いちばん新しい版でない BREX を指している文書。** これまでは、`brexDmRef` の発行番号を見ずに、同じ DMC の BREX のうち発行番号のいちばん大きいものに照合していました。これからは、書かれた発行番号の BREX に照合します。Issue 4.0 の配布物では、`brexDmRef` を持つ 194 件のうち 72 件で、違反の数が変わりました。
> - `brexDmRef` に発行番号が無い文書と、書かれた発行番号の BREX が無い文書は、これまでどおり発行番号のいちばん大きいものに照合します。

- `verification.brex` に `layerIssues[]` が増えます。照合した層ごとに、`brexDmRef` が指した発行番号（`requested`）と、照合に使った発行番号（`used`）を、`004-00` の形で返します。
- 次の 3 つの場合は、`layerIssues[]` の項目と `_notes` で知らせます。`brex.state` は変えません（`passed` のままです）。
  - 指した発行番号の BREX が無く、別の版で照合した（`requestedNotFound`）。
  - 照合に使った版より新しい版が CSDB にある（`newerIssue`）。古い版に通っても、新しい版の決まりに沿っていることは分かりません。
  - 作業中の版（`inWork` が `00` でない）の BREX で照合した（`inWork`）。
- 連鎖の 2 層目以降（BREX が持つ `brexDmRef`）にも、同じ決まりを当てます。
- `verify_csdb` の `totals` に、`brexRequestedIssueNotFound`・`brexNewerIssueAvailable`・`brexInWork`（当てはまる層を持つ文書の数）が増えます。1 件以上あれば `_notes` にも書きます。`reportPath` に書く結果の `brex.layers[]` には `selection` が増えます。
- 修正: 1 回の呼び出しの中で BREX を覚える処理が、DMC だけを鍵にしていました。発行番号も鍵に入れました。

## 0.15.0 (2026-12-01)

既定 BREX を、文書の S1000D の版に合わせて扱います（[shuji-bonji/s1000d-stack#34](https://github.com/shuji-bonji/s1000d-stack/issues/34)）。依存の `@shuji-bonji/s1000d-core` を `^0.27.0` に上げました。

> [!IMPORTANT]
> 既存の結果が変わります。
>
> - 文書か、連鎖の中の BREX が、文書と違う S1000D の版の既定 BREX を `brexDmRef` で指しているとき、その既定 BREX には照合しません。`verification.brex.state` は、これまでの `passed`（または `violations`）ではなく `incomplete` になり、`verification.brex.missingIssue`（例: `{ "needed": "4.2", "found": ["7"] }`）が付きます。
> - `verification.brex` に `defaultBrexReached` が増えます。連鎖が、自分自身を参照する自作の BREX で終わるときは `false` で、`state` は `passed` のままです。`_notes` に、既定 BREX の決まりには照合していないことを書きます。

### 変更

- **違う版の既定 BREX には照合しません**（s1000d-core 0.27.0）。既定 BREX は、その版の仕様書の決まりを書いたもので、版ごとに DMC が違います。違う版の既定 BREX に通っても、文書の版の決まりに沿っていることは分からないためです。版は、パッチを外した元の版で比べます（`4.1` の文書と、`S1000D_4-1-A` を宣言する既定 BREX は同じ版です）。プロジェクトの BREX が文書と違う版のスキーマで書かれていても、照合します。
- `verify_data_module`・`suggest_fixes` の `_notes` に、上の 2 つの場合の文を足します。

### 追加

- `verify_csdb` の `totals.brexIssueMismatch`（違う版の既定 BREX に照合しなかった件数）と `totals.brexWithoutDefaultBrex`（連鎖が既定 BREX に届かなかった件数）。1 件以上あれば、`_notes` にも書きます。

### テスト

- `src/server.test.ts` の 2 件に、`defaultBrexReached` と注記の確認を足しました。

## 0.14.0 (2026-12-01)

英字の付いたパッチの版（`S1000D_4-1-A`）を、元の版（`4.1`）と区別して扱います（[shuji-bonji/s1000d-stack#36](https://github.com/shuji-bonji/s1000d-stack/issues/36)）。依存の `@shuji-bonji/s1000d-core` を `^0.26.0` に上げました。

> [!IMPORTANT]
> 既存の結果が変わります。Issue 4.1 の配布物を置いた環境が対象です。
>
> - `S1000D_4-1-A` を宣言した文書（配布物では、Patch 4.1.A・B・C・E の既定 BREX）は、`target.issue` と `schema.issue` が `4.1` ではなく `4.1.A` になり、Patch 4.1.A の XSD だけで検証します。Patch 4.1.A の XSD を置いていなければ、`schema-not-found`（`missingIssue.needed` は `4.1.A`）になります。
> - `S1000D_4-1` を宣言した文書は、Patch 4.1.A の XSD を使わなくなります。`S1000D_SCHEMA_DIR`（設定ファイルの `schemaDirs`）で Patch 4.1.A のフォルダーを選んでいても同じです。Patch 4.1.A の XSD で確かめたいときは、引数 `issue: "4.1.A"` を渡します。
> - `list_schemas` は、Patch 4.1.A のフォルダーの `issue` を `4.1.A` と返します。
>
> 数字のパッチ（`4.0.1`・`4.0.2`）と、Issue 4.2・7 の結果は変わりません。

### 変更

- 文書の版と XSD の版を、パッチの英字まで比べます（s1000d-core 0.26.0）。`4.1` と `4.1.A` は別の版です。
- 足りない版がパッチのとき（`4.1.A`・`4.0.2`）、`_notes` の案内に、その XSD が元の版の配布物の「Patches」の中にあることを書きます。
- `validate_schema` の引数 `issue` の説明に、パッチの版の書き方（`"4.0.2"`・`"4.1.A"`）を足しました。

## 0.13.0 (2026-11-30)

文書の版と違う版の XSD では、検証しないようにしました（[shuji-bonji/s1000d-stack#33](https://github.com/shuji-bonji/s1000d-stack/issues/33)）。依存の `@shuji-bonji/s1000d-core` を `^0.25.0` に上げました。

> [!IMPORTANT]
> 既存の結果が変わります。配布物を 1 つの版しか置いていない環境で、別の版の文書を検証すると、これまでは `schema.state` が `valid` か `invalid` でしたが、`schema-not-found` になります。たとえば、Issue 7 の配布物だけを置いて Issue 4.0 の文書を検証していた場合です。文書の版の配布物を `S1000D_SPEC_DIR` の下に置くと、検証します。

### 変更

- **`validate_schema`・`verify_data_module`・`verify_csdb`・`suggest_fixes` は、文書の版と同じ版の XSD だけを使います。** これまでは、`xml_schema_flat/` が 1 つしか無いと、版を比べずにその XSD で検証していました。Issue 4.0 の文書が Issue 7 の XSD に通ると `valid` が返り、`verification.target.issue` と `verification.schema.issue` を見比べない限り、別の版で検証したことに気付けませんでした。
- `list_schemas` の `example` は、見つかった先頭の版の文書を例にします。これまでは Issue 7 の文書に固定していました。

### 追加

- **`verification.schema.missingIssue`。** 文書の版と違う版の XSD しか無いときに、`{ "needed": "4.0", "found": ["7"] }` の形で返します。`needed` は文書の版で、この版の配布物が要ります。`schema.locate` にも同じ値を入れます。
- **足りない版の配布物を置くまでの操作を、`_notes` に書きます。** 入手先（[S1000D Downloads](https://users.s1000d.org/)）、展開する場所（`S1000D_SPEC_DIR` の下）、`list_schemas` での確かめ方です。
- **`verify_csdb` の `missingSchemaIssues` と `totals.schemaIssueMismatch`。** 足りない版ごとの文書の数（例: `[{ "needed": "4.0", "objects": 12 }]`）と、その合計です。`reportPath` の JSON にも入ります。
- **`verification.schema.issueNotCompared`。** 文書の版か XSD の版が読めず、比べられないまま検証したときに付きます（`document` / `schema` / `both`）。`_notes` にも書きます。この場合は、これまでと同じく 1 つだけある XSD で検証します。
- `validate_schema` に `issue` を渡して、文書に書かれた版と違う版の XSD で検証したときは、そのことを `_notes` に書きます。

### テスト

- 自作のテストを 3 件足し、1 件に確認を足しました（`src/server.test.ts`）。

## 0.12.0 (2026-11-29)

配布物の中に、同じ版で中身の違う XSD が複数あるときの選び方を足しました（[shuji-bonji/s1000d-stack#25](https://github.com/shuji-bonji/s1000d-stack/issues/25)）。Issue 4.1 の配布物には、XML Schema Package・直下の `xml_schema_flat`・Patch 4.1.A の 3 組があります。

依存の `@shuji-bonji/s1000d-core` を `^0.20.0` に上げました。

### 追加

- **優先して使う XSD のフォルダーを、利用者が選べます。** 環境変数 `S1000D_SCHEMA_DIR`（区切り文字で複数）か、設定ファイルの `"schemaDirs"` に、`xml_schema_flat/` そのものか、それを含むフォルダー（パッチのフォルダーなど）を書きます。同じ版の XSD が複数あるとき、選んだフォルダーのものを使います。指定が無ければ、名前の順で先に見つかったものを使います。
- **同じ版で中身の違う XSD がほかにあるとき、`verify_data_module`・`validate_schema` などの `_notes` で知らせます。** 使ったフォルダー、使わなかったフォルダー、選び方を書きます。
- `list_schemas` の `schemaDirs[]` に、`alsoAt`（中身が同じだったほかのフォルダー）と `preferred`（利用者が選んだフォルダー）を足しました。

### core 0.19.0 に上げたことで変わること

- 中身が 1 バイトも違わない XSD の写し（データ辞書の中の写しなど）は、1 つにまとめて数えます。
- 先頭に BOM（U+FEFF）がある XML を検証できます（[shuji-bonji/s1000d-stack#23](https://github.com/shuji-bonji/s1000d-stack/issues/23)）。
- `brex` を省いたときの既定 BREX は、同じ DMC の中で発行番号のいちばん大きいものになります。
- Issue 4.0 の Patch 4.0.2 の XSD は、版が `4.0.2` と読まれます。

### 修正

- **版の違う文書を続けて検証しても、XSD の import 先が前の版のものになりません**（s1000d-core 0.20.0）。Issue 7 の文書を検証したあとに Issue 4.x のコメントを検証すると、`xlink.xsd` などが Issue 7 のものになり、XSD を読み込めずに `xsd.ran: false` になることがありました。

## 0.11.0 (2026-11-24)

依存の `@shuji-bonji/s1000d-core` を `^0.18.0` に上げました。Grok Build の試用（2026-11-05）の所見 F-11 への対応です（hub の `eval/hosts/grok-build/reports/2026-11/FINDINGS.md`）。

### 追加

- **`reconcile_dml` の `notListed` の行に、そのファイルの版（`issueInfo`）が付きます。** これまでは `kind`・`path`・`fileName`・`target` だけで、版はファイル名から読むしかありませんでした。値は core 0.18.0 が CSDB の索引から返します。これまでの項目は変わりません。
- `reconcile_dml` の説明に、`notListed` の行が `issueInfo` を持つことを書きました。

### テスト

- 自作の CSDB で、`notListed` の行の `issueInfo` がファイルの版と同じであることを確かめるテストを足しました。

## 0.10.0 (2026-11-24)

### 追加

- **すべてのツールの応答の最後に、`_server`（`name`・`version`・`core`）を足しました。** 答えたサーバーのパッケージ名と版、実際に読み込んでいる s1000d-core の版です。成功の応答、想定内の失敗（`{"error": …}`）、想定外の失敗（`isError: true`）のすべてに付きます。ホストが古いプロセスのまま動いているときに、応答から見分けるためです（hub の DECISIONS の D-38、Issue [shuji-bonji/s1000d-stack#12](https://github.com/shuji-bonji/s1000d-stack/issues/12)）。成功の応答の、これまでの項目と順番は変わりません。結果がオブジェクトでないときは `{"result": …, "_server": …}` にします。サーバーの instructions にも `_server` の意味を書きました。

依存の `@shuji-bonji/s1000d-core` を `^0.17.0` に上げました（`CORE_INFO` を持つ版です）。

## 0.9.0 (2026-11-24)

Grok Build の試用で見つかった、参照の件数の食い違いを直しました。依存の `@shuji-bonji/s1000d-core` を `^0.16.0` に上げました（`VerificationStatus.references.specificationReferences` を返す版です）。

### 変更（応答が変わります）

- **仕様書（モデル識別コード `S1000D`）への `dmRef` は、どの「unresolved」にも数えません。** これまでは、`check_references` の `references.unresolvedCount` は 0 なのに、同じ応答の `counts.dmRef.unresolved` と、`suggest_fixes`・`verify_data_module` の `verification.references.unresolvedCount` は仕様書への参照を数えていました。今後は `counts.dmRef.unresolved` も `verification.references` も仕様書への参照を除いて数え、未解決が仕様書への参照だけの DM は `verification.references.state` が `resolved` になります（件数は `verification.references.specificationReferences`）。`verify_csdb` の `totals.referencesUnresolved` にも、そうした DM は数えません。
- サーバーの instructions の「Reading results」に、この数え方を書き足しました。

## 0.8.1 (2026-11-17)

依存の `@shuji-bonji/s1000d-core` を `^0.13.0` に上げました。core 0.13.0 の変更は、既にあるデータモジュールの構造を変える編集（`editContent`）の追加です。このサーバーの動きは変わりません。

## 0.8.0 (2026-11-17)

依存の `@shuji-bonji/s1000d-core` を `^0.12.0` に上げました。このサーバーのコードは変えていませんが、core が BREX の違反に返す修正候補を変えたので、`suggest_fixes` の応答が次のように変わります。`verify_data_module`・`verify_csdb`・`check_references`・`reconcile_dml` の応答は変わりません。

### 変更（応答が変わります）

- **条件付きで禁止する BREX ルールの候補が、「この要素を取り除く」ではなくなります。** objectPath に述語がある禁止ルールでは、条件を成り立たなくする変更（属性の値を変える `replace`、要素を足す `add`）を候補にします。候補の `target` は、違反の場所から見た道です（例: `identAndStatusSection/dmStatus/@issueType`）。確からしさは `several` か `none` で、決められなければ候補なしです。述語の無い objectPath は、これまでどおり「取り除く」を `exact` で返します。
- **属性が無いことが条件の BREX ルールに、候補か注記を返します。** 属性が無い場所が 1 か所で、足す値の出どころ（XSD が列挙している値、`applicRefId` のときの文書の中の `applic` の `id`）があるときは、`add` の候補を `several` で返します。場所が複数のとき、値の出どころが無いときは候補なしのままで、`note` に場所の数と最初の 3 つの道、使える値を書きます。

詳しくは s1000d-core の CHANGELOG の 0.12.0 にあります。

## 0.7.2 (2026-11-16)

依存の `@shuji-bonji/s1000d-core` を `^0.11.0` に上げました。core 0.11.0 の変更は本文の読み取りです。このサーバーの動きは変わりません。

## 0.7.1 (2026-11-16)

依存の `@shuji-bonji/s1000d-core` を `^0.10.0` に上げました。core 0.9.0 と 0.10.0 の変更は、本文の読み取りと下書きの組み立てです。このサーバーの動きは変わりません。

## 0.7.0 (2026-11-06)

Grok Build の試用（hub の `eval/hosts/grok-build/reports/2026-11/FINDINGS.md` の F-01・F-02・F-03）で見つかった点を直しました（[#2](https://github.com/shuji-bonji/s1000d-verify-mcp/issues/2)・[#3](https://github.com/shuji-bonji/s1000d-verify-mcp/issues/3)・[#4](https://github.com/shuji-bonji/s1000d-verify-mcp/issues/4)）。依存の `@shuji-bonji/s1000d-core` は `^0.8.2` のままです。

### 変更（動きが変わります）

- **ツール引数の `csdbDirs` は、設定を置き換えます。** これまでは、渡したフォルダーと `S1000D_CSDB_DIR`・設定ファイル（`~/.config/s1000d-stack/config.json`）の `csdbDirs` を足し合わせていたため、渡したフォルダーだけを検証するつもりでも、設定側のフォルダーの DM が結果に混ざりました。引数で渡したときは、そのフォルダーだけを使います。渡さないときは、これまでどおり設定を使います。BREX は、これまでどおり `S1000D_SPEC_DIR`（既定 BREX）も探します。
- **存在しないフォルダーは `_notes` で知らせます。** これまでは、渡したフォルダーが無いと何も知らせずに落としていました。使わなかったフォルダーを `_notes` に書き、1 つも残らないときは `no-csdb` を返します（詳細に、無かったフォルダーを書きます）。
- **呼び出し側が直せる誤りは、`isError` ではなく `{"error": {"code", "path", "detail"}}` で返します**（s1000d-writer-mcp と同じ形）。`code` は `file-not-found`（`verify_data_module` などの `path` にファイルが無い）・`no-csdb`（`verify_csdb`・`reconcile_dml` で CSDB のフォルダーが 1 つも無い）・`input-error`（XML が大きすぎる、`path` と `xml` のどちらも無い、DML・DDN でない文書を `reconcile_dml` に渡したなど）。`path` は直す引数の場所（`/path`、`/csdbDirs` など）です。これまでの `{"error": "…"}`（文字列）と `isError: true` は、想定外の失敗（サーバーの障害）にだけ使います。

### 修正

- plugin の説明（`.claude-plugin/plugin.json` の `description`）が「5 tools」のままで、`suggest_fixes` と `reconcile_dml` を挙げていませんでした。「7 tools」にし、2 本を書き足しました。

## 0.6.1 (2026-10-29)

hub の E2E テスト（`e2e/`）で見つかった 2 点を直しました。ツールの入出力は変えていません。依存の `@shuji-bonji/s1000d-core` は `^0.8.2` です。

### 修正

- CSDB の索引を、フォルダーの組み合わせごとに 1 回だけ作ってプロセスが動いている間は作り直していたため、サーバーを起動した後に writer などが書いた DM が、`verify_csdb`・`check_references`・`reconcile_dml` などから見えませんでした（再起動するまで「見つからない」「数えられない」）。呼び出しのたびに、索引を作ったときのフォルダーの指紋（core の `fingerprintDirs`: ファイルの相対パス・大きさ・更新時刻。中身は読まない）と今の指紋を比べ、違えば作り直します。XSD のフォルダーの探索結果は、配布物が変わらない前提でこれまでどおり覚えます。
- `brexDmRef` が無く BREX の層も渡されていない DM で、BREX を 1 層も照合していないのに `verification.brex.state` が `passed`（`layers: 0`）になっていました。core 0.8.2 の修正で、`not-run` と `reason`（"no brexDmRef in the document and no BREX layer was given"）になります。

## 未リリース

### 確認

- 版（Issue）が混ざった CSDB で `verify_csdb` が DM ごとに `xsi:noNamespaceSchemaLocation` の版に合う `xml_schema_flat/` を選ぶことを、自作の XSD 2 版分（Issue 7 と 4.2 の形）でテストに固定しました（段階 2.5 の作業 8）。同じ本文でも版によって valid / invalid が変わること、どの版にも合わない DM は他の版の XSD で代用せず `schema-not-found`（理由 `issue-mismatch`）になることを確かめています。動作の変更はありません。

## 0.6.0 (2026-10-28)

### 追加

- 7 本目のツール `reconcile_dml`（段階 2.5 の作業 5、D-19）。DML か DDN（`path` / `xml`。省くと CSDB の DML・DDN をすべて）を CSDB と照合し、行ごとに `found` / `issue-mismatch` / `not-found` / `not-checked` と、DML に載っていない DM・PM（`notListed`）を返します。既定では `found` の行を省き（`includeFound: true` で含める）、`maxItems`（既定 200）で件数を抑えます。処理は core 0.6.0 の `readDml` / `readDdn` / `reconcileDml` / `reconcileDdn`。`instructions` と README に、DML の値を解釈しないこと、中身の検証は `verify_csdb` で行うことを書きました。
- `verify_csdb` の `include` に `dme`（拡張 DMC のデータモジュール）を足しました。

### 変更

- 依存を core `^0.6.0` に上げました。

## 0.5.0 (2026-10-27)

### 追加

- Streamable HTTP での起動（`--http`。`--host` / `--port` / `--path` / `--allowed-host` / `--allowed-origin`。段階 2.5 の作業 4、D-19）。MCP SDK v2 の `createMcpHandler` を `node:http` に載せました。`GET /healthz` は名前と版を返します。loopback に束縛したときは `Host` と `Origin` を localhost 系に限り、それ以外では検査しません。認証・権限・マルチテナントは持ちません（製品側の責務）。既定の stdio は変わりません。

## 0.4.0 (2026-10-27)

### 変更

- 依存を core `^0.5.0` に上げ、`verify_csdb` が CSDB の各オブジェクトを `readFileSync(o.path)` ではなく索引の `read()`（core 0.5.0 の `CsdbSource`）から読むようにしました。既定のフォルダー実装では結果は変わりません。製品側が `CsdbSource` を差し込む土台です（段階 2.5 の作業 3）。ツール引数の `path` と `xml` の読み取りはこれまでどおりです。

## 0.3.0 (2026-10-27)

### 追加

- `S1000D_SPEC_DIR` / `S1000D_CSDB_DIR` が無いときに、設定ファイル `~/.config/s1000d-stack/config.json`（`XDG_CONFIG_HOME` に従う、`S1000D_CONFIG` で変更可）の `specDir` / `csdbDirs` を読むようにしました（core の `resolveStackConfig`）。Claude Desktop が plugin で入れたサーバーに環境変数を渡さず、plugin の `env` の `${VAR}` も置き換えないためです。置き換えられずに渡った `${VAR}` は使わず、応答の `_notes` に理由を書きます。配布物の場所が決まらないときの案内にも、設定ファイルの場所を出します。
- `instructions` と README（英語・日本語）に設定ファイルの説明を足しました。

**core 0.4.0（`resolveStackConfig`）の公開後に依存を上げてから公開します。**

## 0.2.0 (2026-10-27)

段階 2.5 の作業 2（D-19、design/agent-platform.md「修正提案の設計」）。依存を `@shuji-bonji/s1000d-core` `^0.3.0` に上げました。

### 変更

- core 0.3.0 で BREX の NOTATION の照合が直りました。除外（`allowedNotationFlag="0"`）だけの `notationRuleList` を持つ BREX に照合すると、これまで使われているすべての NOTATION が違反になっていましたが、0.2.0 からは除外されたものだけが違反になります（Bike Samples では NOTATION の違反が 36 件 → 0 件）。`verify_data_module` と `verify_csdb` の BREX の違反の件数が変わります。

### 追加

- ツール `suggest_fixes`: `verify_data_module` と同じ検証を行い、core の `suggestFixes` で違反ごとの修正候補（`Fix`）を返します。応答は `verification`・`fixCount`・`byConfidence`・`fixes`・`omitted`・`applicability`。仕様書の章への `dmRef` は既定で一覧に出さず件数だけを返し（`includeSpecificationReferences` で出せる）、`maxFixes`・`maxCandidates` で量を絞れます（切った修正には `candidateCount`）。`product` を渡すと、製品の値が足りず判定できない適用性に ACT・CCT・PCT の値を候補として付けます。BREX の連鎖は 1 回の呼び出しの中で 1 度だけ読みます。
- `instructions` に「候補の外の値を提案しない」「`confidence: none` なら利用者に聞く」「`range` / `pattern` は値ではなく制約」「`provide` は製品の入力で文書の変更ではない」「修正の適用はしない」を追加。

## 0.1.1 (2026-10-27)

MCP Registry と claude-plugins marketplace に載せるための版。ツールと応答は 0.1.0 から変わっていません。

### 追加

- `package.json` に `mcpName`（`io.github.shuji-bonji/s1000d-verify-mcp`）、リポジトリ直下に `server.json`（MCP Registry 用。npm パッケージには同梱しない）、`.claude-plugin/plugin.json`（Claude Code の plugin 定義）
- `scripts/sync-plugin-version.mjs`: `npm version` のフックで `plugin.json` と `server.json` の版を `package.json` に揃える

## 0.1.0 (2026-10-26)

最初の版。段階 2 の s1000d-verify-mcp です（ROADMAP の作業 6）。

### 追加

- 5 ツール: `verify_data_module` / `validate_schema` / `check_references` / `verify_csdb` / `list_schemas`
- `initialize` の `instructions` に「しないこと」（準拠の判定、重大度の解釈、BREX ルールの説明、適用性の判定、仕様書の同梱）を先に書く
- 検証の処理は `@shuji-bonji/s1000d-core` 0.2.0（`verifyDataModule` / `findSchemaDirs` / `Libxml2SchemaValidator` / `CsdbIndex`）を呼ぶだけ。応答の `verification` は core の `VerificationStatus`
- 仕様書の章への `dmRef`（モデル識別コード `S1000D`）は `references.specificationReferences` として別枠で返す

### 注記

- `S1000D_SPEC_DIR` の下のデータ辞書（`data_dictionary_7/Files/xml_schema_flat/`）にある XSD の写しは使いません。import が絶対 URL で、libxml2 がオフラインでは解決できないためです。core 0.2.1 でも同じ除外が入ります。
