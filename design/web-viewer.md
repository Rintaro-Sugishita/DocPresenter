# Web 版の閲覧ページ — GitHub の URL を渡してプレビューする（引き継ぎメモ）

2026-10-13 記。VS Code 拡張側の作業（フォルダ分け・テンプレート・テーマ・新しい図のコマンドまで）を
コミットした時点で、Web 版の実装をクラウドのセッションに引き継ぐためのメモ。**段階 1 は実装済み（§6）。**

## 0. 目的

**誰でも設計書を読めるようにする。** GitHub に上がっている `.md`（または `.dgm`）の URL を渡すと、
DocPresenter の組版でそのままプレビューが出るページを作る。VS Code も Git も無い人（顧客・他部署）が対象。

## 1. 決まっていること

| 項目 | 決定 | 根拠 |
|---|---|---|
| 進め方 | **段階 1 から**：公開リポジトリの URL を貼るとプレビューできる閲覧ページ（**サーバ無し**） | ユーザー合意（2026-10-12） |
| 段階 2 | 認証中継を使った非公開リポジトリ対応 | [提供形態 §3.2](platforms.md) |
| 段階 3 | ブラウザ上でのレビュー指摘（後回しにした「案 B」と合流） | [サーバの位置づけ](server-architecture.md) / [レビューモデル §9.6](review-model.md) |
| Web 版の位置づけ | 「お試しと閲覧」が既定 | [decisions.md](decisions.md) |
| 中身の経路 | **設計書の中身はサーバを通さない**。GitHub REST API と raw 配信は CORS 対応なのでブラウザから直接読む | [提供形態 §3.2 制約 2](platforms.md) |

## 2. 段階 1 の仕様（案）

### 2.1 入口

- 閲覧ページ `…/view.html?src=<GitHub の URL>`。共有リンクとしてそのまま配れる形にする。
- 受け付ける URL：
  - `https://github.com/<owner>/<repo>/blob/<ref>/<path>`（ブラウザで見ている URL をそのまま貼れる）
  - `https://raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>`
  - 余力があれば `…/tree/<ref>/<folder>`（フォルダの文書一覧を出す）
- URL 入力欄のある最初の画面も用意する（`src` が無いとき）。

### 2.2 ref とパスの切り分け（要注意）

ブランチ名に `/` が入ることがある（`feature/login` など）ので、
`blob/<ref>/<path>` は URL だけでは切れない。

- `GET /repos/{owner}/{repo}/branches` と `/tags`、または `GET /repos/{owner}/{repo}/commits/{候補}` を
  長い候補から順に試して、存在する最長の ref を採る。
- 40 桁の SHA ならそのまま。
- 解決した ref は**コミット SHA に固定**して表示する（画面に SHA を出す）。レビューの指摘はコミットに
  結び付く（[review-model.md](review-model.md)）ので、それと揃う。共有リンクも SHA 付きにできるようにする。

### 2.3 ファイルの集め方

**`Workspace.read` は同期**（[packages/build/src/workspace.ts](../packages/build/src/workspace.ts)）なので、
ビルドを呼ぶ前に必要なファイルを全部取ってきて、メモリ上の `Workspace` を作る。

- 取得は `https://raw.githubusercontent.com/<owner>/<repo>/<sha>/<path>`（API の回数制限にかからない）。
- 何を取るか：
  1. 渡された文書。
  2. その `@import` を再帰的にたどったもの（`.md` `.dgm` `.table` `.mmd`、`overlay` の画像、部品ライブラリ）。
     パスは**取り込む側のファイルからの相対**で解決する。
  3. 画像（png/jpg/gif/svg）は `dataUrl()` 用にバイトで取り、`data:` URL にする。
  4. テーマ：`.docpresenter/themes/<theme>/theme.css` → `themes/<theme>/theme.css` → 同梱、の順
     （`themeOf`/`themePaths`、[build.ts](../packages/build/src/build.ts)）。
  5. 他文書への参照 `@文書番号:ラベル` を解決するなら、リポジトリの `.md` 一覧が要る →
     `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1` を **1 回だけ**呼んで一覧を得る（認証なしで 60 回/時の制限内）。
     一覧は `Workspace.list()` にもそのまま使える。
- `@import` をたどる処理は、ビルドのグラフ読み（[graph.ts](../packages/build/src/graph.ts)）と同じ規則で。
  可能ならグラフ側に「足りないパスを返す」関数を足して、取得 → 再読込を不足が無くなるまで回す形にすると、
  規則が二重にならない。

### 2.4 表示

- ビルドの HTML 出力（`build(workspace, { formats: ['html'] })`）をそのまま iframe か本体に出すのが最短。
- 余力があれば、シート表示（[packages/editor](../packages/editor/)）の**閲覧モード**で出す。編集は無効。
- PDF はブラウザで組版して書き出せる（[pdf-engine.md §7.7](pdf-engine.md)、デモ画面のボタンで実績あり）。
  「PDF をダウンロード」ボタンを付ける。
- Mermaid は `@docpresenter/editor/mermaid` の描画を使う。
- 言語は [tools/web-shell/locale.mjs](../tools/web-shell/locale.mjs) の仕組み（初回に尋ねて localStorage、`?lang=`）を使う。

### 2.5 失敗の出し方

黙らない。どれも画面に理由を出す。

| 状況 | 出すこと |
|---|---|
| 非公開リポジトリ・存在しない（404） | 「公開されていないか、見つかりません」。段階 2（ログイン）の予告 |
| API の回数制限（403、`x-ratelimit-remaining: 0`） | 解除される時刻（`x-ratelimit-reset`） |
| 取り込み先が無い | ビルドの診断（diagnostics）をそのまま一覧で |
| 文書でない URL | 受け付ける URL の形を示す |

### 2.6 置き場所と配信

- 静的ページだけで成り立つので GitHub Pages などに置ける。サーバは要らない。
- ソースは新しいパッケージ `packages/app-web`（[backlog.md](backlog.md) #10）。束ねは既存の
  [tools/build-editor-demo.mjs](../tools/build-editor-demo.mjs)（rolldown で 1 枚の HTML にしている）を手本にする。
- フォントは閲覧者の PC のものを使う（PDF に埋め込むのも閲覧者のフォント）。

## 3. 検証の手順

- 単体テスト（vitest）：URL の切り分け（`/` 入りのブランチ・タグ・SHA・raw URL）、`@import` の閉包の収集
  （`fetch` を差し替えて、フォルダ分けした文書・`../../shared/` の参照・画像を含める）。
- 実物：このリポジトリ（公開にするか、公開の検証用リポジトリを用意）の `sample/docs/auth-design.md` と、
  フォルダ分けした文書（`docs/<領域>/<名前>.md`）を開いて、VS Code 拡張の書き出しと同じ見た目になること。
- Playwright で画面を確かめる既存のやり方は `tools/check-*.mjs` / `tools/shot-*.mjs` を参照。

## 4. 決まったこと（2026-10-12）

| 項目 | 決定 |
|---|---|
| 公開先 | **このリポジトリの GitHub Pages**。`https://rintaro-sugishita.github.io/DocPresenter/view.html?src=<GitHub の URL>`（`/DocPresenter/` 直下でも同じページが開く）。配信は `.github/workflows/pages.yml` |
| 正式版とプレビュー版（2026-12-16、2026-12-19 改） | **タグの push で出す**（`main` へのマージでは出さない）。根元が**正式版**（偶数マイナーの最新のタグ）、`/preview/` が**プレビュー版**（プレリリース＝奇数マイナーを含む最新のタグ。左下に「プレビュー版」と出る）。タグは拡張機能と同じ `ext-v<版>`（`tools/tag-release.mjs` が付ける）で、Web だけ出すなら `web-v<版>`。正式版のタグがまだ無いあいだは根元もプレビュー版。Pages の環境 `github-pages` の配置規則で、これらのタグを許可しておく。サインインを使うなら、OAuth アプリのリダイレクト先に `/preview/view.html` も足す |
| 手元で動かす | `tools/web-viewer.bat`（Windows）/ `tools/web-viewer.sh`（macOS・Linux）。ビルドして `tools/serve-web-viewer.mjs` で `out/web` を `localhost` に配り、ブラウザを開く。`file://` では開けない（モジュールの読み込みと設定の取得が止まる） |
| ドメイン | 取得しない。`github.io` のまま |
| `.dgm` 単体の URL | **受け付ける**。図だけを 1 枚の文書として出す（その場で `@import` 1 行の文書を組み立てる） |
| `tree/` の URL | **段階 1 に入れる**。フォルダの下の `.md` と `.dgm` を一覧にし、押すとその文書を開く |

残る検討：非公開リポジトリの閲覧者に GitHub アカウントを求めない手段（書き出した HTML/PDF の配布、案 B のサーバ）は段階 3 で。

## 5. 引き継ぎ時点の状態

- ブランチ：`claude/docpresenter-service-6rm7u3`（当時の既定ブランチ。2026-11-02 に `main` へ改名）。テスト 687 件・`tools/check-*.mjs` は全件通過。
- VS Code 拡張の配布用パッケージは `tools\package-vscode.bat`（`out/vsix/` に出る）。
- 直近で入ったもの（Web 版にも関係する）：
  - 書き出しはフォルダの構成を保つ（`outputStem`。`docs/` も含め作業場の構成のまま）。
  - テーマは `.docpresenter/themes/` を優先（`themeOf`）。
  - テンプレートの差し込み口 `{{root}}`（リポジトリ直下への相対パス）。
  - PDF にはレビュー指摘と回答が注釈として入る（`docpresenter.pdfReviewNotes`）。閲覧ページの PDF も同じ経路を通る。
    編集画面で書いたコメント（`type: comment`）は載らない（[review-model.md §9.8](review-model.md)）。
  - 2026-11-11：閲覧ページの図も拡大・縮小できる（Ctrl+ホイール、図の右上のボタン。拡大中はドラッグで動かせる）。

## 6. 段階 1 の実装（2026-10-12）

| 部分 | 場所 | 中身 |
|---|---|---|
| URL と ref | [packages/app-web/src/hosts/github.ts](../packages/app-web/src/hosts/github.ts)（§7.5 でホストごとに分けた） | `blob/` `tree/` `raw/`・raw ホスト（`refs/heads/` 付きも）・リポジトリだけの URL を受ける。ref はブランチとタグの一覧（各 1 ページ）から最長一致、無ければ `commits/{候補}` を短い順に。SHA ならそのまま。応答はページを開いているあいだ覚えておく（言語を変えても API を使わない） |
| ファイル集め | [packages/app-web/src/view.ts](../packages/app-web/src/view.ts) `gather` | **規則を二重に持たない**ために、§2.3 の「足りないパスを返す関数」ではなく、組版そのものを回して「読もうとして無かったパス」を集め、取ってきてまた回す。取り込み・overlay の画像・部品ライブラリ・テーマは、ビルドと描画が読むとおりに集まる。400 ファイルを超えたら止めて言う |
| `.dgm` 単体 | 同 `viewingRoot` | 図の隣に `@import "<図>"` だけの文書を組み立てる（図の中の相対パスがそのまま効く） |
| `tree/` | 同 `viewableUnder` | フォルダの下の `.md` と `.dgm`（`.docpresenter/` などの道具の置き場は除く）。リンクは SHA 固定 |
| 画面 | [packages/app-web/src/viewer.ts](../packages/app-web/src/viewer.ts) | 本文はビルドの HTML 出力の body。テーマはリポジトリのもの（`themeOf`）→ 同梱。Mermaid は `@docpresenter/editor/mermaid` |
| PDF | [pdf.ts](../packages/app-web/src/pdf.ts) ＋ [fonts.ts](../packages/app-web/src/fonts.ts)（押したときに読み込む） | 組版は画面と同じ。フォントは**閲覧者の PC のもの**をローカルフォント API（`queryLocalFonts`、Chrome / Edge）で読む。使えないブラウザでは理由を出して作らない。レビュー指摘も注釈として載る（`.review.yml` を押したときに取る） |
| 束ね・配信 | [tools/build-web-viewer.mjs](../tools/build-web-viewer.mjs) → `out/web/`、[.github/workflows/pages.yml](../.github/workflows/pages.yml) | `view.html`（と同じ中身の `index.html`）・`viewer.js`・`harfbuzz-subset.wasm`。タグ（`ext-v*`・`web-v*`）の push で Pages に出る |
| 検証 | `packages/app-web/test/`（単体 27 件）、[tools/check-web-viewer.mjs](../tools/check-web-viewer.mjs)（ブラウザ 28 項目） | ブラウザ検証は GitHub を sample/ で差し替え、`/` 入りブランチ・図・画像・Mermaid・PDF・`.dgm`・フォルダ・404・回数制限・電話の幅を見る |

**公開に要る設定**：リポジトリの Settings → Pages → Source を「GitHub Actions」にする。リポジトリが非公開のままでも、
閲覧ページ自体は（プランが許せば）公開できるが、**閲覧ページが読めるのは公開リポジトリの文書だけ**である。

**分かっている残り**

- ~~束（`viewer.js`）が 6.6 MB ある~~ → **Mermaid は使う文書のときだけ、PDF の書き手（pdf-lib・fontkit・フォント読み）は押したときだけ読む**（ES モジュールに分割。最初に読むのは 450 KB）。
- 他文書への参照 `@文書番号:ラベル` の解決は、ビルド側にまだ無い（[backlog.md](backlog.md) #13b と同じく、ビルドに入れば閲覧ページにも効く）。

## 7. 非公開・社内のリポジトリへ — 段階 2 以降の方針（案、2026-10-12）

[提供形態 §3.2](platforms.md) の決定（認証中継は要るが、**設計書の中身はサーバを通さない**）を、
GitHub 以外にも広げたときの形。**要検証**と書いたものは実測するまで決めない。

### 7.1 骨格：取り先を差し替えられるようにする

段階 1 のうち GitHub に固有なのは [github.ts](../packages/app-web/src/github.ts) だけで、ファイル集め・組版・PDF は
`FileSource`（一覧・テキスト・画像）しか見ていない。これを**ホストの差し替え口**に格上げする。

| 口 | 役目 |
|---|---|
| `parse(url)` | そのホストの URL か、owner/project/repo・ref・path は何か |
| `resolve` | ref をコミットに固定する（どのホストでもコミット固定は守る。レビューの錨がコミットに結び付くため） |
| `files` / `text` / `image` | 一覧と中身 |
| `authorize` | トークンの得方（無し / PAT / OAuth / Entra ID） |

URL のホスト名で振り分け、社内ホストは**設定ファイル**（閲覧ページの隣の `viewer.config.json`：ホスト名・種類・API の根・OAuth の client id）で足す。

### 7.2 ホストごとの経路

| ホスト | 中身の取り方 | 認証 | ブラウザ直結（中身がサーバを通らない）の可否 |
|---|---|---|---|
| **GitHub（非公開）** | 段階 1 と同じ REST API。ただし raw ホストは使わず `contents` API（raw ホストはトークン付きの CORS を返さない、**要検証**） | OAuth（**認証中継が要る**：トークン窓口に CORS が無く、シークレット必須）。逃げ道に PAT（fine-grained・読み取り専用） | ○。中継が見るのは認可コードとトークンだけ |
| **GitHub Enterprise Server** | 同じ API が `https://<host>/api/v3` | 同上（GHES 側に OAuth App を登録） | API の CORS は GHES の設定次第（**要検証**） |
| **GitLab（self-managed / .com）** | `/api/v4/projects/:id/repository/tree`・`/files/:path/raw?ref=` | OAuth ＋ PKCE を公開クライアントとして持てる → **中継が要らない見込み**（**要検証**） | 見込みあり |
| **Gitea / Forgejo** | `/api/v1/repos/{o}/{r}/git/trees`・`/raw/` | OAuth ＋ PKCE、または PAT | CORS は管理者が `app.ini` の `[cors]` で開ける |
| **Azure DevOps Services** | `dev.azure.com/{org}/{project}/_apis/git/repositories/{repo}/items`（`recursionLevel=Full` で一覧、`versionDescriptor` で ref） | **Entra ID の SPA ＋ PKCE**（MSAL.js、公開クライアント。中継不要）。逃げ道に PAT | **API の CORS が不透明（§3.2 制約 5、要実測）**。通らなければ 7.3 の B |
| **Azure DevOps Server（オンプレ）** | 同じ API が `https://<server>/{collection}/...` | Windows 統合認証（NTLM/Kerberos）か PAT | CORS をまず期待できない → 7.3 の B |
| **素の Git（SSH / smart HTTP だけ）** | REST API が無い。ブラウザからは clone できない（smart HTTP に CORS が無い） | — | ✕ → 7.3 の B（`git archive` か clone して配る小さな口） |

### 7.3 社内ネットワークの Git — 閲覧ページを**社内に置く**のが基本

公開の github.io に置いたページから社内の Git を読むのは、次の三つで実質的に塞がれる。

1. **混在コンテンツ**：https のページから http の社内サーバは読めない。
2. **ブラウザのローカルネットワークアクセス制限**：公開サイトから私設アドレスへの要求には、Chrome などが許可の確認を挟む（または拒む）。
3. **CORS**：社内サーバが `rintaro-sugishita.github.io` を許可しなければならない。社外のオリジンを許す設定は、審査で通りにくい。

段階 1 の閲覧ページは**静的ファイルだけ**（`out/web/`）なので、そのまま社内に置ける。置き方は二通り。

- **A. 社内の Web サーバに置き、Git サーバの API に CORS を開ける**（Gitea・GitLab のように設定で開けるもの）。
- **B. 同じオリジンの逆プロキシの下に置く**：`https://docs.example.local/` に閲覧ページ、`/git/` を Git サーバへ転送。
  **ブラウザから見て同一オリジンなので CORS が要らない**。Azure DevOps Server・素の Git・CORS を開けられないサーバはこれ。
  中身はプロキシを通るが、**社内で完結し、開発元には渡らない**ので「中身が開発元に渡らない」訴求は保てる。
  素の Git は、このプロキシ側に `git archive` / `ls-tree` を返す小さな口を足す（[サーバの位置づけ](server-architecture.md) の self-host 版と同じバイナリに入れる）。

認証は社内 SSO（Entra ID・AD FS など）にプロキシ側で寄せられるので、閲覧者に Git のアカウントを求めずに済む道もここにある（§4 の残る検討）。

### 7.4 順序（案）

1. **ホストの差し替え口**（7.1）と、**PAT の入力**（`sessionStorage` にだけ置き、そのホストにしか送らない）。サーバ無しで、GitHub 非公開・GHES・GitLab・Gitea がすぐ読める。
2. **GitHub の OAuth**：認証中継（[§3.2](platforms.md)、コメント収集と同じバイナリ）を立てる。
3. **Azure DevOps**：まず CORS を実測。通れば Entra ID ＋ PKCE で中継なし、通らなければ B。
4. **社内配置の手引き**：`out/web/` ＋ `viewer.config.json` ＋ 逆プロキシの設定例（nginx / IIS）。

### 7.5 実装済み：PAT で読める範囲（2026-10-12）

7.4 の 1 を実装した。**閲覧者もリポジトリの持ち主もサーバを用意しなくてよい**範囲である。

| | 実装 | 実物での確認 |
|---|---|---|
| 差し替え口 | [hosts/base.ts](../packages/app-web/src/hosts/base.ts) の `Host`（`resolve` / `files` / `text` / `image` / `webUrl` / `tokenHelp`）。どのホストかは **URL の形だけで決める**（設定ファイルは要らない）：`_git` → Azure DevOps、`/-/` → GitLab、`src/branch|tag|commit` → Gitea / Forgejo、`blob|tree` → GitHub（github.com 以外なら Enterprise）。サーバの `owner/repo` だけの URL は種類が分からないので、既知のホスト（gitlab.com・codeberg.org・gitea.com）に限って受ける | — |
| GitHub / Enterprise | [hosts/github.ts](../packages/app-web/src/hosts/github.ts)。トークンがあるとき・Enterprise では、中身を **contents API**（`application/vnd.github.raw+json`）から取る。raw ホストはトークン付きの要求を CORS で通さない（プリフライトで 403 を実測） | API は環境の制約で未実測（段階 1 と同じ経路） |
| GitLab | [hosts/gitlab.ts](../packages/app-web/src/hosts/gitlab.ts)。入れ子のグループ、`search=^…` で ref の候補を 1 ページに絞る、一覧はページを追う（50 ページまで）。トークンは `PRIVATE-TOKEN`（権限 `read_api`） | gitlab.com で CORS（`private-token` を許可）と読み取りを確認 |
| Gitea / Forgejo | [hosts/gitea.ts](../packages/app-web/src/hosts/gitea.ts)。一覧は `truncated` のあいだページを追う。名前に `/` を含む ref は `commits?sha=` で引く。トークンは `Authorization: token …` | codeberg.org で CORS（`Authorization` を許可）と読み取りを確認 |
| Azure DevOps | [hosts/azure.ts](../packages/app-web/src/hosts/azure.ts)。Services（dev.azure.com・*.visualstudio.com）と Server（コレクションまでを起点に）。ref は `version=GB…/GT…/GC…`、注釈付きタグは `peelTags`。トークンは Basic の password（権限 `Code: Read`）。サインインへの転送は追わずに「トークンが要る」と言う | dev.azure.com で **CORS が `authorization` を許可すること**を実測（§3.2 制約 5 の「不透明」はここで解けた）。公開リポジトリで読み取りを確認 |
| トークン | [tokens.ts](../packages/app-web/src/tokens.ts)。**sessionStorage**（タブを閉じれば消える）に起点ごとに置き、**その起点にしか送らない**。localStorage には置かない（同じ github.io のページすべてから読めるため）。**http の起点には送らない**。URL には載せない。バーの「トークンを消す」で消せる | — |
| 画面 | 非公開・サインインが要る・トークンが効かない、のどれでもトークンの入力欄を出す。作る場所（各ホストの PAT の画面）と要る権限を添える。回数制限（GitHub の 60 回/時）でも出す：トークンがあれば 5,000 回/時 | — |
| 検証 | 単体 58 件（[test/hosts.test.ts](../packages/app-web/test/hosts.test.ts)）、ブラウザ 45 項目（非公開 GitHub をトークンで開く・効かないトークン・消す・GitLab・Azure DevOps を含む）、実物 7 項目（[tools/check-hosts-live.mjs](../tools/check-hosts-live.mjs)、ネットワークが要るので手で流す） | — |

**届かない場合**（どれも画面に「接続できない／このページからの読み取りを許可していない（CORS）／社内のサーバ」と出る）：
社内ネットワークのサーバは、公開の github.io からは 7.3 の三つの理由で読めないことが多い。そのときは `out/web/` を社内に置く（7.3 の A / B）。
**OAuth（7.4 の 2）と社内配置の手引き（7.4 の 4）は未実装。** 社内のファイルを見る道としては、まず §8（フォルダを開く）を使う。

## 8. この PC のフォルダを開く — サーバ無しの社内向けの道（2026-10-13 実装）

**Web ページは、文字で渡されたパス（`\\server\share\docs`、`file://…`）を読めない。** ブラウザの安全上の制限であり、
URL で社内のファイルを指す形はどう組んでも成り立たない。そこで**閲覧者自身にフォルダを渡してもらう**。
OS から見えていれば、社内の共有フォルダ（UNC パス・割り当てたドライブ）も同じように渡せる。

| 渡し方 | ブラウザ | 備考 |
|---|---|---|
| 「フォルダを選ぶ」（`showDirectoryPicker`） | Chrome / Edge | 選んだフォルダの handle を IndexedDB に覚え、次からは「前回のフォルダを開く」で開ける（ブラウザの許可を 1 回押す） |
| ページへのドラッグ＆ドロップ | Chrome / Edge / Firefox / Safari | Chromium では handle も取れるので同じく覚える。ほかは `webkitGetAsEntry` で読み、覚えない |

- **サーバ不要・送信なし・CORS なし。** 中身はブラウザの中だけで読む。
- 実装は [local.ts](../packages/app-web/src/local.ts)。2 つの渡し方を同じ小さな木（`FolderNode`）にそろえ、一覧を作ってから、
  中身は文書が求めたときに読む（GitHub などと同じ `FileSource`。ファイル集め・組版・PDF はそのまま）。`.git` と `node_modules` の中には入らない。2 万件で止めて言う。
- **`.git` からブランチとコミットを読む**（`HEAD` → `refs/heads/…` → `packed-refs`）。画面には「作業フォルダ（main @ abc1234）」と出し、
  **コミットしていない変更を含みうる**ことを添える。PDF のレビュー情報にはそのコミットを `clean: false` で入れる
  （[decisions.md](decisions.md) のとおり、作業フォルダではレビューの錨がコミットに一致する保証が無い）。
- フォルダの中の移動はページ内で行い（`?local=<パス>` と履歴で「戻る」が効く）、**リンクとしては共有できない**。
  読み直したときは覚えたフォルダを出し、無ければ選び直してもらう。
- 画面の構造：リポジトリでもフォルダでも、一覧と文書は同じ描き方（viewer.ts の `Place`）。違うのは見出しの帯とリンクだけ。
- 検証：単体 10 件（[test/local.test.ts](../packages/app-web/test/local.test.ts)。標本のフォルダを渡して組版まで）、ブラウザ 11 項目
  （フォルダの選択を OPFS のフォルダに差し替え：一覧・`.git` の表示・`../shared` を含む文書・GitHub に何も尋ねない・戻る・読み直して開き直す）。
  ドロップはブラウザ検証で再現できない（本物のフォルダの entry を合成できない）ので、entry の読み方を単体で確かめている。

## 9. 一覧の木・タブ・配色・閲覧者の指摘（2026-12-16 実装）

フィードバック（Web 版）への対応。

| 項目 | 実装 | 実装場所 |
|---|---|---|
| フォルダの階層表示 | フォルダ／URL を開いた一覧を**木**で出す（フォルダにはフォルダの絵、開いていれば開いた絵。文書は紙、図は二つの箱をつないだ絵。フォルダごとに開け閉め、「すべて開く／閉じる」）。80 件までは最初から全部開く | [tree.ts](../packages/app-web/src/tree.ts)（`fileTree`・`filterTree`・`drawTree`） |
| ファイル名の絞り込み | 一覧の上の欄に打つと**ファイル名の部分一致**で絞る（大文字小文字・全角半角を区別しない、空白区切りはすべて含むもの）。フォルダ名に一致したらその中身は全部残す。Esc で消す、Enter で先頭を開く | 同上 |
| 文書の横のファイル一覧 | 文書を開いても一覧を**左に出したまま**にする。開いている文書に印、そのフォルダは開く。× と ☰ で閉じる／出す、縁のドラッグで幅（ダブルクリックで元の幅）。開閉と幅は localStorage に覚える。電話の幅では文書の上に重ねて出し、選ぶと閉じる | [viewer.ts](../packages/app-web/src/viewer.ts)（`drawSide`・`resizer`） |
| ページ内の移動 | 一覧から別の文書へは**ページを読み直さずに**移る（リポジトリでも。履歴に積むので「戻る」も効く）。ホストの API に尋ね直さないので回数制限を食わない。一覧の開閉・絞り込みもそのまま | 同上（`linkTo`・`popstate`） |
| タブ切り替え表示 | シートが複数ある文書は、presenter と同じく**シート 1 枚ずつ、タブで切り替え**て出す（←→ キーでも）。タブは VS Code と同じく**画面の下端**に置き、シートが短くても位置は動かない（文書が画面の高さを埋め、残りをタブが取る）。見た目も VS Code の画面のタブに揃える。バーの「通し表示／タブ表示」で切り替え、選んだ方を覚える。印刷・PDF は常に全シート | [sheets.ts](../packages/app-web/src/sheets.ts) |
| ライト／ダーク | バーの「配色」で 自動（OS に合わせる）／ライト／ダーク。覚える | viewer.ts（`applyScheme`） |
| 編集できなくても指摘 | バーの「指摘」で右に指摘パネル。**リポジトリにある指摘**（この文書についての `*.review.yml`）をページに印をつけて一覧し、**新しい指摘**を本文の文字選択・図の図形・表のセル（右クリック）から足せる。錨は VS Code の指摘と同じ（[review-model.md](review-model.md) §3）。内容は Ctrl+Enter で確定、タグはリポジトリ設定 `review: tags:` の候補から選ぶか打つ。足した指摘は保存するまでブラウザ（localStorage）に置く | [review.ts](../packages/app-web/src/review.ts) |
| 指摘ファイルの保存 | **既存の指摘ファイルには書かず、新しいファイルを作る**：`reviews/<日付>-<文書名>.review.yml`（同名があれば `-2`…）。リポジトリなら**ダウンロード**（置いてコミットしてもらう）、この PC のフォルダ（書き込みを許可したもの）なら**フォルダの `reviews/` に直接書く**。形式は VS Code が書くものと同じ（`appendScreenComment`）。コミットはリポジトリなら表示中のコミット、作業フォルダなら `.git` のコミットに `uncommitted: true` | 同上・viewer.ts（`writeInto`） |

- ビルドの HTML は図の `data-path` をリポジトリ基準で書くが、指摘の錨の計算（VS Code と共通の `@docpresenter/editor/reviews`）は文書基準で読む。指摘を付けるときにページ上の名前を文書基準に直している（`figurePathsFromDocument`）。
- 検証：単体（[test/tree.test.ts](../packages/app-web/test/tree.test.ts)・[test/review.test.ts](../packages/app-web/test/review.test.ts)）、ブラウザ 56 項目（[tools/check-web-viewer-panels.mjs](../tools/check-web-viewer-panels.mjs)：木・絞り込み・ページ内移動で API を呼ばない・閉じる／幅・タブ・印刷で全シート・配色・指摘の追加／セル／編集／ダウンロードの中身と錨・フォルダへの書き込み・電話の幅）。従来の [check-web-viewer.mjs](../tools/check-web-viewer.mjs)（57 項目）は通し表示で流す。

### 9.1 相談事項への回答（未実装）

**Backlog のリポジトリ URL は受け付けられるか。** 今の作り（ブラウザから Git ホストの API を直接読む）では**難しい見込み**。
Backlog API v2 には Git リポジトリの一覧やプルリクエストはあるが、ファイルの木や中身を返す口が見当たらない（要確認）。
Web 画面の raw 表示はログインのクッキーが前提で、別のオリジン（github.io）からはクッキー付きで読めない。
現実的な道は、(1) clone したフォルダを §8 で開く（今すぐ使える）、(2) 閲覧ページを社内に置き、Backlog の Git を clone して `git archive` を返す小さな口を同じオリジンに置く（§7.3 の B）。
Backlog の API が中身を返せると分かれば、ホストの差し替え口（`hosts/`）に足すのは 1 ファイルで済む。

**単一ファイルの閲覧は可能か。** **可能（実装済み）**。`…/blob/<ref>/<path>` の URL を渡すとその文書だけを出し、
`@import` している図・表・画像・部品ライブラリ・テーマは**同じリポジトリの同じコミットから**たどって取る（§2.3）。
フォルダの一覧（木）も同じリポジトリのものが横に出る。まだできないのは他文書への参照 `@文書番号:ラベル` の解決（ビルド側に無い。§6 の残り）。

**ブラウザの閲覧セッションで API キーを避けられないか。** **そのままでは不可**（→ サーバ無しでできる分は §10 で実装した）。github.com などにログインしたクッキーは、
閲覧ページ（別のオリジン）からの API 呼び出しには使えない（ホスト側の CORS がクッキー付きの要求を許さない。許せばどのサイトからでも
閲覧者になりすまして読めてしまうため）。キーの貼り付けを無くす道は次の三つ。
1. **OAuth でログイン**（「GitHub でログイン」を押すだけ）：GitLab・Gitea・Azure DevOps（Entra ID）は PKCE で**サーバ無し**にできる見込み。
   GitHub はトークン交換に CORS が無くシークレットも要るので、**交換だけを中継する小さなサーバ**が要る（§7.4 の 2）。
2. **閲覧ページを社内の SSO の内側に置く**（§7.3 の B）：Git サーバと同じオリジンにすれば、社内ログインのクッキーがそのまま効く。
3. **この PC のフォルダを開く**（§8）：clone 済みならキーは要らない。

**Web で編集もできるようにするのは大変か。** 編集画面そのもの（シート表示・図のキャンバス）は VS Code 版と同じ部品なので
**載せること自体は中程度**。大変なのは**保存**で、ここは経路で別物になる。
- **この PC のフォルダ**：書き込みを許可したフォルダなら、そのままファイルに保存できる（今回、指摘ファイルの書き込みで同じ仕組みを使った）。
  上書きの前に、読んだときから外で変わっていないか（更新日時・中身）を確かめる必要がある。**最初に作るならこちら**。
- **URL（Git ホスト）経由**：保存はコミットになる。書き込み権限のトークン（OAuth の方が安全）、複数ファイルを 1 コミットにする
  （GitHub なら blob → tree → commit → ref の更新）、読んだコミットから枝が進んでいたら**競合**として止める、保護ブランチには
  直接書けないので**ブランチを切ってプルリクエスト**にする、の四つが要る。ホストごとに API が違うので、`hosts/` の各実装に「書く」口を足すことになる。
- 進め方の案：(1) フォルダの編集 → (2) GitHub の「ブランチ＋プルリクエスト」で保存 → (3) 他のホスト。→ (1) を §11 で実装した（2026-12-16 合意：ローカル限定で始め、URL 経由を後から足しやすい形に）。

## 10. サーバ無しのサインイン（OAuth ＋ PKCE、2026-12-16 実装）

§9.1 の 1 のうち、**サーバ無しでできるホスト**を実装した。トークンを作って貼る代わりに「〇〇にサインイン」を押すだけで読める。

| 項目 | 内容 |
|---|---|
| 仕組み | OAuth 2.0 の認可コードフローを **PKCE（S256）・公開クライアント**で行う。閲覧者はホストの画面で許可し、ページに戻ったコードを**ブラウザから直接**トークンに替える。シークレットは無いので、置き場所のサーバも要らない（[signin.ts](../packages/app-web/src/signin.ts)） |
| 対象 | **GitLab**（gitlab.com・self-managed、権限 `read_api`）、**Gitea / Forgejo**（`read:repository`。トークン窓口の CORS はサーバの `[cors]` 設定次第）、**Azure DevOps**（Microsoft Entra ID、`vso.code`。アプリは「シングルページ アプリケーション」として登録）。**GitHub は不可**：トークン窓口に CORS が無く、シークレットも要るため、交換だけを中継するサーバが要る（§7.4 の 2、未実装）。GitHub は従来どおりトークンを貼る |
| 設定 | 閲覧ページの隣に `viewer.config.json` を置く（無ければサインインは出ない）。書式は出力の `viewer.config.example.json`：`{"signIn":[{"origin":"https://gitlab.com","type":"gitlab","clientId":"…"}]}`。Azure DevOps は `origin` を組織の URL（`https://dev.azure.com/<組織>`）に、`tenant` にディレクトリ ID |
| ホスト側の登録 | 各ホストに OAuth アプリを 1 つ登録する。**リダイレクト URI は閲覧ページの URL そのもの**（例 `https://<user>.github.io/DocPresenter/view.html`。`index.html` で開くなら、そちらも）。GitLab は「Confidential」を外す、Gitea は「機密クライアント」を外す |
| トークンの扱い | 貼ったトークンと同じ（sessionStorage・その起点にだけ送る・http には送らない）。区別のため `bearer:` を付けて置き、どのホストにも `Authorization: Bearer` で送る。期限の近いものはリフレッシュトークンで黙って更新する。「トークンを削除」で消える |
| 安全 | `state` を照合し、始めていない応答は受け付けない。戻ったら URL からコードを消す（読み直しで二度替えない） |
| 検証 | 単体 9 件（[test/signin.test.ts](../packages/app-web/test/signin.test.ts)：RFC 7636 の例でチャレンジ・コード交換・state の照合・拒否・更新）、ブラウザ 8 項目（[check-web-viewer-panels.mjs](../tools/check-web-viewer-panels.mjs)：GitLab を模したホストで、許可 → 戻る → PKCE で交換 → 非公開プロジェクトを開く）。**実物のホストでの CORS は未実測**（GitLab と Entra ID は公開クライアントの交換を許す想定。Gitea はサーバ設定次第） |

## 11. Web での編集 — この PC のフォルダ（2026-12-16 実装）

> **凍結（2026-12-16 決定）**：ここまでで止める。消さないが広げない（§11.2 の URL 経由の保存も作らない）。
> 編集する人には VS Code の Web 版（vscode.dev / github.dev）で拡張機能を使ってもらう方を優先する（[platforms.md](platforms.md) の Web 拡張の節）。

§9.1 の進め方 (1)。**この PC のフォルダ（書き込みを許可したもの）を開いたときだけ**、文書・図に「編集」が出る。
押すと VS Code の presenter と**同じ編集画面**（シートのタブ・ブロック編集・表のグリッド・図のキャンバス）になり、保存でフォルダのファイルに書く。
URL で開いたリポジトリには、まだ「編集」を出さない。

### 11.1 三つに分けた

| 層 | 役目 | ファイル |
|---|---|---|
| 保存先 `EditTarget` | 「変更の束」を**全部か無しか**で保存する。各変更は**読んだときの中身（base）**を持ち、保存先は今の中身と比べて、違えば**何も書かずに**競合として返す | [editing/target.ts](../packages/app-web/src/editing/target.ts) |
| フォルダ `folderTarget` | File System Access API で書く。押したときに書き込みの許可を求める（`requestPermission`）。フォルダを作りながら書く・消す。フォルダの外を指すパスは拒む | [editing/folder.ts](../packages/app-web/src/editing/folder.ts) |
| 変更の束 `EditSession` | 編集中のファイル（LF）と、読んだときの中身。**変更・新規・削除・移動・画像**をまとめ、保存時に**元の改行コード（CRLF なら CRLF）**へ戻す。競合のあと「ほかでの変更を読み込む」でそのファイルだけ相手の版からやり直せる | [editing/session.ts](../packages/app-web/src/editing/session.ts) |
| 画面 | VS Code の WebView の組み立て（[entry.ts](../packages/app-vscode/src/webview/entry.ts)）から、VS Code への送信を `EditSession` への変更に置き換えたもの。図だけを開いたときは図を包む仮の文書で出し、仮の文書は保存しない。編集画面のコードは「編集」を押したときに読み込む（閲覧だけの人は読まない） | [editing/editor.ts](../packages/app-web/src/editing/editor.ts) |

画面の作法：保存は「保存」か **Ctrl+S**（書きかけのブロックも含めて）。バーに「未保存の変更 n ファイル／保存済み」。
未保存のまま別のファイルへ移る・「編集を終える」・ページを閉じるときは確かめる。新しく作ったファイルは保存後に一覧へ出る。

### 11.2 URL 経由（Git ホスト）を足すとき

**画面と `EditSession` はそのまま**で、`EditTarget` の実装を一つ足し、`Place.editTarget` に渡すだけにしてある（ホスト版の `Place` を作る `hostPlace` で）。
`save(changes, note)` に来るものは、フォルダのときと同じ「パス・新しい中身（または削除・画像のバイト）・読んだときの中身」の束と、コミットメッセージ（`note.message`、既に組み立てている）。

| ホスト側で要ること | どこで |
|---|---|
| 書き込み権限のトークン（GitHub: Contents Read and write、GitLab: `api`、Azure: Code Write） | §10 のサインインの scope を足す。GitHub は中継が要るのでまず PAT |
| 束を 1 コミットにする | GitHub: blob → tree（`base_tree` は表示中のコミット）→ commit → ref 更新。GitLab: `POST /repository/commits` の `actions`。Gitea: `POST /contents`（複数ファイル）。Azure: `POST /pushes` |
| 競合 | 表示中のコミットから枝が進んでいたら、変わったファイルが `changes` と重なるかを比べ、重なれば `conflict`（重ならなければ進んだ先に積む） |
| 保護ブランチ | 直接書けなければ新しいブランチに積んでプルリクエスト（マージリクエスト）を作り、`where` にその URL を返す。画面は「保存しました（プルリクエスト: …）」と出す |
| 保存後 | 新しいコミットに `Place` を作り直す（`reread` と同じ口）。共有リンクも新しいコミットを指す |

検証：単体 9 件（[test/editing.test.ts](../packages/app-web/test/editing.test.ts)：変更なしは保存しない・CRLF・新規/変更/移動/削除/画像を一度に・競合で何も書かない・読み直し・同名の新規ファイル・ホストにも同じ束が渡る・許可の拒否・フォルダの外）、
ブラウザ 23 項目（[tools/check-web-edit.mjs](../tools/check-web-edit.mjs)：OPFS のフォルダで、編集画面・段落を書いて Ctrl+S・CRLF のまま・その段落だけ・競合で止める・相手の版を読み込む・未保存で移ろうとすると確かめる・破棄して戻る・図のキャンバスで文字を直して `.dgm` に書く・仮の文書は書かない・URL では出さない）。
