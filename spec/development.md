# 開発フロー

このドキュメントは、`jpmap_terrain` における日常的な実装作業の進め方を定義します。

## 基本フロー

1. Issue を作成し、目的・背景・完了条件を明確化する
2. ブランチを作成して実装する
3. ローカルで lint / typecheck / test を実行する
4. Pull Request を作成し、影響範囲を記載する
5. レビュー対応後に再度検証し、マージする

## 実装前の確認

- 仕様変更を伴う場合は、関連ドキュメントを更新対象に含める
- 変更が API / 型 / 挙動に及ぶ場合、PR本文に影響範囲を明記する

## Node / npm のバージョン固定

**リポジトリ直下の `.tool-versions` が Node バージョンの唯一の正本**である。

- ローカル: [asdf](https://asdf-vm.com/) がカレントディレクトリの `.tool-versions` を自動的に参照する。初回のみ `asdf install` を実行する。
- CI: `ci.yml` / `deploy.yml` の `actions/setup-node` が `node-version-file: '.tool-versions'` で同じバージョンを解決する。

**なぜ固定が必要か**: `package-lock.json` の生成結果は **npm のバージョンによって変わる**。npm は optional な依存（`@rolldown/binding-wasm32-wasi` など）の peerDependencies をどこまで lock に記録するかがバージョンごとに異なる。
そのため CI と異なる npm で `npm install` すると、CI 側の `npm ci` が `Missing: <pkg> from lock file` で失敗する。

そのため以下を守ること。

- 依存関係を更新して `package-lock.json` を再生成する際は、必ず `.tool-versions` で指定された Node / npm を使うこと。作業前に `node -v` / `npm -v` で確認する。
- Node のバージョンを更新する場合は `.tool-versions` を変更し、同じコミットで `npm install` を実行して `package-lock.json` を再生成すること。
- 上記は `scripts/checkToolVersions.mjs` により機械的に検知する（`npm run lint` および `package-lock.json` をステージした際の pre-commit フックから実行される）。
- `.tool-versions` には **`nodejs` の1行のみを記述し、コメント行を追加しない**こと。`actions/setup-node` は正規表現 `^(?:node(js)?\s+)?v?(?<version>[^\s]+)$` で行を走査するため、空白を含まない単独トークンの行（例: `#memo`）があるとそれをバージョンとして誤解釈する。
  `nodejs` 以外のツールはローカルの `~/.tool-versions`（グローバル設定）側で管理する。

> 補足: 過去に「CIがx64・開発機がmacOS arm64」というCPUアーキテクチャの差が原因と推測していたが、実際にはアーキテクチャは無関係だった。同一の npm バージョンを使えば、macOS arm64 と Linux x64 で生成される `package-lock.json` はバイト単位で一致する。

## CI による自動検証

`.github/workflows/ci.yml` により、`pull_request` および `main` への push を対象に以下を自動実行する。

1. `npm ci`
2. `npm run lint`
3. `npm run typecheck`
4. `npm run test:unit`
5. `npm run build`

**背景**: 以前は `.github/workflows/deploy.yml`（タグpush時のみ実行）以外にCIが存在せず、依存関係更新PRがマージされた時点で `package-lock.json` が壊れていても、次にリリースタグを打つまで誰も気づけなかった（詳細は #580 参照）。`ci.yml` により、PRの時点・`main` マージ直後に `npm ci` の整合性を含めて自動検証されるため、**手動での事前確認を毎回覚えておく必要はない**。

- `npm run test:visuals`（Playwright Visual Regression Test）はCIに含めていない。引き続き開発者がローカル（macOS）で手動実行する。理由は以下のとおり。
  - スナップショット画像は地図データの利用規約違反に当たる可能性があるため `.gitignore` で除外しており、CI上に比較基準が存在しない（既存のスナップショットも `-darwin.png` 命名でmacOS専用）。
  - 本リポジトリは公開リポジトリのため、失敗時の差分画像をActionsのartifactにアップロードすると第三者がダウンロード可能になり、リポジトリに置くのと同じ問題が生じる。
- 代わりに、描画結果に影響し得る依存の更新でローカル実行が漏れないよう、`.github/workflows/visuals-guard.yml`（運用ガード）で実施記録を強制している。

### 運用ガード（visuals-guard）

全PRで起動し、`scripts/checkVisualsGuard.mjs` で以下を判定する。対象依存の差分が無いPRは成功となる。画像・レポートは一切アップロードしない。`paths: package-lock.json` で起動対象を絞らないのは、スキップされたworkflowのチェックがPendingのまま残り、必須チェックに設定した場合にlockfileを変更しないPRがマージ不能になるため。

1. baseとPRの `package-lock.json` を比較し、`@babylonjs/*` / `@playwright/test` / `playwright` / `playwright-core` の版に差分（追加・削除を含む）があるかを調べる。`playwright` / `playwright-core` は同梱ブラウザ（chromium-headless-shell）の版を決めるため対象に含める。
   - baseまたはPRの `package-lock.json` が `packages` セクションを持たない形式（lockfile v1）の場合は、対象依存の更新を判定できないため失敗させる（判定できない形式を素通りさせない）。
   - 比較対象のbaseは、checkoutしたマージコミット（baseとPR headのマージ）の第1親とする。実行時点のbaseブランチ先端を使うと、待機中に別PRがマージされた場合に異なる時点のlockfile同士を比較し、対象の依存を変更していないPRまで誤って失敗するため。
2. 差分がある場合、PR本文に、現在の対象依存に紐付くチェック済みの実施確認行が無ければ失敗させる。
   - 実施確認とみなすのは、チェックボックス記号（`- [x]`）を除いた本文が、PRテンプレートの確認事項の行、またはガードのエラーメッセージが出力する行と**完全に一致**する場合のみ。否定を前置きした行や、`npm run test:visuals:update` / `--update-snapshots` / `-u`（比較ではなく基準の上書き）を書いた行は実施確認とみなさない。
   - 受理するのは、GitHub上でチェック済みのタスクリストとして描画される最上位の行（行頭にインデントの無い行）のみ。HTMLコメント（`<!-- -->`）内・fenced code block内・引用（`>`）内の行は、画面上にチェックボックスとして表示されないため受理しない。行頭にインデントのある行も、親項目の下の入れ子のタスクやインデントコードになり得るため受理しない。
   - 行末には `（対象依存: <指紋>）` を付ける。指紋は、PR側の `package-lock.json` 上の対象パッケージの版の組から計算した12桁の16進数で、ガードのログとエラーメッセージに出力される。行の指紋が現在の値と一致する場合のみ実施確認とみなす。
   - 指紋に紐付けるのは、確認後に対象依存の版を再更新してpushした場合に、古い実施記録のまま通過するのを防ぐため。head SHA ではなく対象依存の版の組に紐付けているので、対象依存と無関係なコミットの追加やリベースでは実施記録は無効にならない。

PR本文の編集（`edited`）でも再判定されるため、ガードが失敗した場合は以下の手順で対応する。

1. ローカル（macOS）で `npm run test:visuals` を実行し、全スクリーンショットの一致を確認する（差分がある場合は原因を調査し、意図した変更であれば基準を更新する）。
2. ガードのエラーメッセージに出力される行（指紋入り）をPR本文に貼り付ける。PRテンプレートの確認事項の行を使う場合は、チェックを入れたうえで `visuals-guard が出力する値` をエラーメッセージに表示された指紋に置き換える。
3. 結果（実行テスト数・所要時間・差分の有無など）は、チェックボックスの行とは別の行に記録する（行の文言を変えると実施確認とみなされない）。

確認後に対象依存の版を再更新した場合は指紋が変わり、ガードが「別の版に対する記録」として失敗する。改めて `npm run test:visuals` を実行し、新しい指紋で行を更新する。

Dependabot のPRはPRテンプレートを使わないため、チェックボックスが存在しない。ガードのエラーメッセージに出力される行を本文に追記する。Dependabot がPRを再作成・リベースすると本文が書き換えられることがあるため、その場合は再度追記する（対象依存の版が変わっていなければ指紋は同じ）。出力される行の例:

```markdown
- [x] ローカル（macOS）で `npm run test:visuals` を実行し、全スクリーンショットの一致を確認した（対象依存: a28a7ce88f60）
```

## リリース（Netlifyデプロイ & npm公開）

タグpushをトリガーに、以下2つのワークフローが**独立して**実行される。

- `.github/workflows/deploy.yml`: Netlify本番環境（デモサイト）へのデプロイ。**全タグ**が対象（`push.tags: ['**']` を使用。`'*'` では `/` を含むタグ（例: `release/v1`）にマッチしないため `'**'` を採用している）。認証情報はNetlifyの長期トークン（`secrets.NETLIFY_AUTH_TOKEN`）。
- `.github/workflows/publish.yml`: npmレジストリへの公開。**`vX.Y.Z` 形式のタグのみ**が対象（`push.tags: ['v*.*.*']`）。npm公開はNetlifyデプロイより影響が大きい（一度公開すると原則取り消せない）ため、対象タグを限定している。
  ただし `v*.*.*` はglobのため `v1.2.3-alpha` 等の意図しないタグにもマッチし得る。そのため `publish.yml` 内の `validate-tag` job で `^v[0-9]+\.[0-9]+\.[0-9]+$` の正規表現による厳密な検証を行い、一致しない場合は（Environment承認を待たずに）早期に失敗させる。
  認証は npmの [Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)（OIDC）方式を採用しており、長期トークンをGitHub Secretsに保持しない。

両ワークフローは同じタグpushイベントで並行してトリガーされ、互いに依存関係はない（一方が失敗してももう一方には影響しない）。

npm公開（`publish.yml`）は `npm-publish` という GitHub Environment に紐付けており、以下の保護ルールを設定している。

- **Required reviewers**: ジョブが実際に `npm publish` を実行する前に、手動承認が必要（誤って想定外のタグをpushした場合の防御）。
- **Deployment branch policy**: `v*.*.*` 形式のタグからのみ実行を許可（ワークフロー側の `on.push.tags` および `validate-tag` job の正規表現検証と、三重に制限）。

- **必ず `main` ブランチにマージされたコミットに対してのみタグを付けること。**
  - Gitのタグはブランチと独立した参照であるため、CIのトリガー設定上は `main` 以外のブランチ（feature branch等）のコミットにタグを付けてpushした場合も、そのコミット内容がそのままNetlify本番環境（デモサイト）へのデプロイおよびnpm公開の対象になってしまう。
  - このリスクはCI側のガードでは完全に防げず（`npm-publish` Environmentの手動承認が最後の防波堤にはなる）、**運用ルールとして開発者が遵守する**ことで担保する。
- タグを付ける前に、対象コミットで `ci.yml` が成功していることを確認する（`main` へのマージ時に自動実行されているはずだが、念のため [Actions](https://github.com/8ga3/jpmap_terrain/actions/workflows/ci.yml) タブで確認する）。
- `package.json` の `prepack` スクリプトが `npm publish` の直前に自動で `clean:lib` → `build:lib` を実行するため、CI上でも同様にライブラリ成果物のみが公開される。
- リリース手順（`vX.Y.Z` は対象バージョンに置き換える。例: `v0.3.1`）:
  1. 対象の変更（バージョン更新PRを含む）が `main` にマージされていることを確認する
  2. `main` を最新化する（`git switch main && git pull`）
  3. `main` の最新コミットにタグを付ける（`git tag vX.Y.Z`）
  4. タグをpushする（`git push origin vX.Y.Z`）— Netlifyへのデモデプロイ（`deploy.yml`）とnpm公開ワークフロー（`publish.yml`）が自動的にトリガーされる
  5. [Actions](https://github.com/8ga3/jpmap_terrain/actions/workflows/publish.yml) タブで `publish.yml` の実行を確認し、`npm-publish` Environmentの承認待ち状態になったら内容を確認のうえ承認する
  6. `npm view jpmap-terrain version` や `npm install jpmap-terrain` で、公開したバージョンが正しく取得できることを確認する

自動化前に手動で公開作業を行う必要がある場合（例: ワークフロー自体に不具合があり緊急対応が必要な場合）は、以下の手順で行う。

- **npm公開はタグが指すコミットから行うこと（`git switch --detach vX.Y.Z` でチェックアウトする）。** `git checkout vX.Y.Z` は同名ブランチが存在すると branch checkout になり得るため、確実に detached HEAD にする `git switch --detach` を使う。タグとコミットの一致を確実にするため意図的にこの状態で作業する。
- `git status` が clean であることを確認したうえで `npm pack --dry-run` を実行し、tarballの中身（`dist/index.mjs` / `dist/index.d.mts` 等のライブラリ成果物 ＋ `README.md` / `LICENSE.md` / `package.json` のみであること）を確認する。
- 問題なければ `npm publish` を実行する（事前に `npm whoami` でログイン状態を確認しておく）。
- 作業後は `git switch main` で `main` ブランチに戻る（detached HEAD状態を解除する）。

## ローカル実行コマンド

```shell
npm start
npm run lint
npm run typecheck
npm run test:unit
npm run test:visuals
```

`server/` は npm workspace で、依存関係はルートの `npm install` / `npm ci` でまとめて入る。`npm run lint` / `npm run typecheck` / `npm run test:unit` は `server/` も対象にする。

`npm run lint` は、Biome に加えて `check:*` のスクリプトを実行する。Markdown の書式は `npm run check:markdown`（markdownlint、設定は `.markdownlint-cli2.jsonc`）で検査し、警告が 1 件でもあると失敗する。コミット時（lint-staged）にも、ステージした Markdown を検査する。

`server/` に依存を追加するときは `npm install <pkg> --workspace server` を使う（`package-lock.json` はルートの 1 つだけ）。

Visual Regression Test の基準更新が必要な場合:

- `npm run test:visuals:update` は毎回実行しない
- 画面表示（UI/描画結果）に意図した変更がある場合にのみ、開発者が基準画像を更新する

```shell
npm run test:visuals:update
```

## Definition of Done

以下をすべて満たした状態を完了とします。

1. 定義済みテストが成功している
2. `npm run lint` と `npm run typecheck` が成功している
3. コーディングルール観点でレビュー済みである
4. 手戻り修正が入った場合、再度 lint / typecheck / test を実行済みである

## 手動テスト: Geolocation（現在地ボタン）

現在地が日本の対応エリア（JAPAN_BOUNDS: lat 20〜46, lon 122〜154）外の場合にトースト通知が表示されることを確認する手順。

### Chrome DevTools で位置情報をオーバーライド

1. DevTools を開く（F12）
2. 右上の `⋮` → **More tools** → **Sensors**
3. **Location** を `Other…` に変更
4. 範囲外の座標を入力（例: `Latitude: 0`, `Longitude: 0`）
5. アプリ上の「現在地を表示」ボタンをクリック
6. 画面下部中央に「現在地は対応エリア外のため、最も近い地点を表示します」のトーストが約3秒間表示されることを確認

### コンソールから直接確認（開発ビルドのみ）

```js
showToast("テストメッセージ")
```

> 開発ビルドでは `window.showToast` が公開されており、コンソールから直接呼び出せます。

## 手動テスト: Meta Quest Browser での AR モード（LAN内 https）

WebXR の AR モードは secure context（https、または `localhost`）を要求するため、Meta Quest 実機のような別端末から dev server（PC）へアクセスする場合は https 化が必要になる。`@vitejs/plugin-basic-ssl` による自己署名証明書で dev 環境のみ https 化する。

**dev 専用**: この方式は開発時の一時的な検証用であり、通常の開発（`npm start`）には影響しない。作業後は必ずサーバーを停止すること（LAN内の他端末から誰でもアクセス可能な状態になるため）。

### 手順

1. PC とMeta Quest実機を同一 LAN（同一 Wi-Fi）に接続する
2. PC で以下を実行する

   ```shell
   npm run start:https
   ```

3. ターミナルに表示される `Network:` の URL（例: `https://192.168.x.x:8080/`）を確認する
4. Meta Quest Browser で上記 URL を開く
5. 自己署名証明書のため「この接続ではプライバシーが保護されません」等の警告が表示される。「詳細設定」→「〜にアクセスする（安全ではありません）」を選択して続行する
6. デモページ（`diorama.html` 等）が表示されることを確認する
7. AR モードのボタンから AR セッションに入室できることを確認する
8. 確認後、ターミナルで dev server を停止する（`Ctrl+C`）

### 既知の注意点

- 自己署名証明書のため、ブラウザ再起動やURL変更のたびに警告が再表示される場合がある
- `server.host` が有効化されるため、この間 LAN 内の他端末からも同じ URL でアクセスできてしまう。信頼できないネットワークでは実行しないこと

## レビュー観点（要約）

- 仕様整合性: 仕様と実装が矛盾していないか
- 型・静的品質: 安易な any 導入や未使用コードがないか
- 変更影響: 画面/API/ドキュメントの影響が明示されているか

詳細は `AGENTS.md` を参照してください。

## 既知の問題・ワークアラウンド

### URL 更新 debounce 遅延

**現象**: ドラッグ後にリロードするとカメラ位置がずれる。

**原因（推定）**: Babylon.js の `ArcRotateCamera` はドラッグ終了直後（pointerup）の時点では
内部状態の確定が完了していない可能性がある。`onBeforeRenderObservable` を通じて取得する
`camera.position` / `camera.target` が、直後のフレームで古い値を返すケースが確認されている。

**ワークアラウンド**:

- `src/demos/viewer/index.ts` の `createUrlUpdater` の debounce を **1000ms** に設定している。
  500ms 以下では地図の場所によって再現することが確認されている。
- pointerup 時に `onCameraInteractionEnd` コールバックで `_notifyIfChanged(force=true)` を
  呼び出すことで、epsilon 比較による取りこぼしを補完している（`jpmapTerrain.ts`）。

**今後の対応**:

- Babylon.js 側のバグである可能性がある。バージョンアップ後に 1000ms 未満で動作するか検証を推奨する。
- `timelapse` などの他のデモで同様の問題が発生した場合は debounce を揃えて調整する。
