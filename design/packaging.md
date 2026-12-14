# パッケージ分割 — 単独で出せるものを、単独で出せる形に保つ

作成: 2026-09-28 / 対象: 作図と Markdown レンダリングの単独公開
関連: [作図モデル](diagram-model.md) / [出力モデル](output-model.md) / [提供形態](platforms.md) / [ライセンス方針](licensing.md)

## 0. 決定事項（ロック済み）

- **公開単位は 3 つに分ける。**「作図（エンジン ＋ GUI）」「Markdown レンダリングエンジン（GUI なし）」「設計書製品」。
- **依存は一方向。** `base ← diagram ← { markdown, pdf, pptx } ← build`、`markdown ← editor`。逆流も循環も作らない。
- **設計書製品は二重実装しない。** `.dgm` の描画も編集も、作図パッケージのものをそのまま使う。
- **共有の土台（base）は最小に保つ。** バイト範囲・編集・inline 記法・共通 UI 部品まで。「共有できるから」で太らせない。
- **CSS もパッケージごとに持つ。** 器が連結して 1 つ入れる。
- **パーサとレンダラは npm のライブラリとして配る。GUI は製品として配る**（§6）。
- **初公開と同時にリポジトリを public にする。再配布は許し、改変は許さない**（[ライセンス方針 §6](licensing.md)）。リポジトリは 2026-11 に public にし、[ライセンス](../LICENSE.md)は 2026-11-04 に発効させた（[同 §8.6](licensing.md)）。

## 1. なぜ分けるか

### 1.1 作図は単体で価値がある

記法が簡単で、差分が読め、GUI で直接操作できる作図ツールは、それだけで需要がある。
設計書という文脈が無くても成立する。**設計書の一機能として埋めておく理由が無い。**

### 1.2 Markdown エンジンは GUI 無しで価値がある

CI で HTML や PDF を吐く、他の製品に組み込む、AI に読ませる形へ投影する。
**画面を持たない使い方のほうが多い**かもしれない。

### 1.3 分ければ二重実装が構造的に起きない

設計書製品が作図の「使う側」になれば、`.dgm` の描画が 2 つ存在しようがない。
[片方だけ直して食い違う](decisions.md)という、最も起きやすい壊れ方が消える。

## 2. 境界線

| パッケージ | 中身 | 依存 | 単独公開 |
|---|---|---|:--:|
| **base** | バイト範囲（`ByteSpan` / `sliceBytes`）、編集（`Edit` / `applyEdit`）、inline 記法の付け外し、共通 UI 部品（メニュー・書式バー・色見本）とその CSS | — | しない（土台） |
| **diagram** | 作図の意味 / レイアウト / スタイル、SVG 描画、部品ライブラリ、編集操作、キャンバス GUI | base | **する** |
| **markdown** | 文書モデル、シート、採番と相互参照、表（`.table`）、HTML 描画 | base, diagram | **する**（GUI なし） |
| **pdf** | PDF（ページ計画・組版済み DOM の読み取り・改ページ・書き出し） | base, diagram | 設計書製品の一部 |
| **pptx** | PPTX（デッキ・DrawingML・書庫） | base, diagram | 設計書製品の一部 |
| **build** | ビルド（ルート探索・参照閉包・診断・成果物の書き出し） | base, markdown, diagram, pdf, pptx | 設計書製品の一部 |
| **editor** | 設計書の GUI（シートタブ・本文ブロック・表のグリッド） | base, markdown, diagram | 設計書製品の一部 |
| **app-vscode-diagram** | VS Code 拡張「DocPresenter Diagram」：`.dgm` の言語・整形・キャンバス・SVG 書き出し | base, diagram | **する**（VS Code 拡張として） |
| **app-vscode** | VS Code 拡張「DocPresenter」：設計書の編集画面・書き出し・レビュー。作図の拡張を拡張パックで連れてくる | base, build, diagram, editor, markdown, pdf | 設計書製品 |

**build と editor は互いを知らない。** ビルドは画面を持たず、エディタは成果物を作らない。
両方が markdown と diagram を使う、というだけの関係である。

**markdown が diagram に依存するのは正しい。** `@import "foo.dgm"` を描けなければ設計書のレンダラではない。
逆に diagram が markdown を知る理由は無い（図は文書を知らない）。

## 3. 何を base に置き、何を置かないか

置く。**どちらの製品でも、同じものが同じ意味で要る**ものだけ。

- **バイト範囲**と**編集**。[編集は必ず 1 つのバイト範囲の置換](decisions.md)という規律は両方に効く。
- **inline 記法の付け外し**（`**` / `*` / `` ` `` / `[…]{color=…}`）。
  [本文・セル・図形ラベルで同じ記法](diagram-model.md)と決めた以上、実装も 1 つでなければ意味がない。
- **共通 UI 部品** — コンテキストメニュー、書式バー、色見本。3 か所で同じ操作にするための部品。

置かない。

- **文書モデル・表・採番・テーマ** — 作図には要らない。
- **レンダラの共通化** — HTML と SVG は出力先が違う。`escapeHtml` のような数行のために依存を作らない。

## 4. CSS もパッケージごとに持つ

エディタの見た目は 1 つの文字列だったが、分けると所属が変わる。

| CSS | 置き場所 |
|---|---|
| メニュー・書式バー・色見本 | base |
| キャンバス（選択枠・取っ手・吸着ガイド・部品の絵） | diagram |
| シートタブ・本文ブロック・表のグリッド | editor |

器が連結して `<style>` に入れる。**作図を単独で動かすときは base ＋ diagram だけで足りる**、という形を保つ。

## 5. 分けたあとも壊れないことの担保

パッケージごとに単体テストを持つ。**境界を越えた import は型検査が止める**
（`tsc --build` のプロジェクト参照）ので、markdown が editor を呼ぶような逆流はコンパイルが通らない。

そのうえで、**作図だけのページを 1 枚ビルドして検証に含める**。

- `tools/build-canvas-demo.mjs` — base ＋ diagram だけを束ねた単独ページ。
- `tools/check-canvas-app.mjs` — そのページを実際に操作して、描画・ドラッグ・図形追加・部品追加・書式バーが動くことを見る。

このページが**文書エンジンを 1 バイトも含まない**ことが、分離が言葉だけでない証拠になる。
実際、作図だけなら 128 KB、設計書の編集画面は 676 KB である。
作図側がうっかり文書側へ依存した瞬間、このページはビルドできなくなる。

## 6. 何を配り、何を製品として持つか

| 出すもの | 形 | ライセンス |
|---|---|---|
| `base` / `diagram` / `markdown` のうち**パーサとレンダラ** | npm のライブラリ | [再配布可・改変不可](licensing.md)（source-available） |
| キャンバス GUI と設計書の編集 UI | 製品（Web / VS Code） | 同上。無償・商用可 |
| リポジトリ全体（`design/` を含む） | public | 同上 |

**ライブラリとして出すのは「読み書きできること」であって、「道具」ではない。**
`.dgm` を読んで SVG にする、Markdown を読んで HTML にする——ここが外から使えると、
CI で出力したい人、別のエディタに組み込みたい人、AI に読ませたい人が自分で繋げる。
道具（GUI）はそのうえに載る製品であり、[分割で既に別パッケージになっている](#2-境界線)。

### 6.1 パッケージの粒度をもう一段割るか

`diagram` は今、**記法・レイアウト・描画**（＝ライブラリとして配りたい部分）と
**キャンバス GUI**（＝製品）を 1 つのパッケージに持っている。依存は
`view/` → その他の一方向なので、**割る必要が出たら割れる**。
[作図だけのページ](#5-分けたあとも壊れないことの担保)が既にその境界を通っている。

割るのは「GUI を配らない」と決めたときでよい。今は同じライセンスで両方出すので、急がない。

## 7. まだ決めていないこと

- **公開名。** 作図ツールの製品名。`.dgm` という拡張子の見え方も含めて決める。
- ~~**ライセンス条文の発効。**~~ → **2026-11-04 に発効**（[`LICENSE.md`](../LICENSE.md)。弁護士なしで法令と照らして直した。[licensing.md §8](licensing.md)）。
- **CLA の同意の取り方。** [文面のドラフトは書いた](../legal/CLA.draft.md)。法人用（CCLA）と、同意を記録する仕組み（bot）が未整備。
- ~~**作図単独の器。**~~ **VS Code 拡張を先に出す**と決めた（2026-10）。`.dgm` の色分け・入力候補・整形・キャンバス・SVG 書き出しを
  **DocPresenter Diagram**（`packages/app-vscode-diagram`、base ＋ diagram だけで作る）に切り出し、設計書の拡張 **DocPresenter** は
  それを**拡張パック**で一緒に入れる。作図だけを使う人は少ないと見て、公開する拡張は 2 つに留めた（文書だけの拡張は作らない）。
- **バージョンの進め方。** 設計書製品が作図の古い版に固定される事態をどう避けるか。

## 8. コマンドラインの npm 配布

`docpresenter` コマンドと、作図側だけの `dgm` コマンドを npm に出す（2026-12-08）。

### 8.1 何を出すか

- **出すのはバンドルであって、ワークスペースのパッケージではない。** `packages/cli` は `@docpresenter/*` に依存するが、
  それらは npm に無い（§6 のライブラリ公開はまだ）。[`tools/build-cli.mjs`](../tools/build-cli.mjs) が自前のコードを
  1 本にまとめ、外に残る依存は `playwright-core` だけ。その `media/` に package.json・README・LICENSE.md を添えて
  [`tools/pack-npm.mjs`](../tools/pack-npm.mjs) が `out/npm/<パッケージ名>/` に組む。`packages/dgm` も同じ形で組む。ワークスペースのパッケージは
  `private` のままなので、誤ってそちらを publish することはない。
- **ブラウザは同梱しない。** PDF・PNG・Mermaid はこの機械の Chrome / Edge で描く（`--chromium` / `DOCPRESENTER_CHROMIUM`）。
  playwright のブラウザ一式（数百 MB）を落とさせない。
- **同梱物のライセンス**は `media/THIRD-PARTY-NOTICES.md`（build-cli.mjs がバンドルの中身から生成）。Mermaid の
  ページスクリプトは自分のバナーに持つ。
- **名前。** 文書側は `docpresenter`。作図側は `dgm` が npm に既にあるので、パッケージ名を `docpresenter-dgm` とし、
  入るコマンドは `dgm` のままにする（2026-12-08）。

### 8.2 手順

```sh
npm run pack:npm            # ビルドして out/npm/docpresenter/・out/npm/docpresenter-dgm/ と各 .tgz を作る
npm install -g out/npm/docpresenter-<版>.tgz   # 公開前に手元で入れて試す
```

版は `docpresenter` が `packages/cli/package.json`、`docpresenter-dgm` が `packages/dgm/package.json` の `version`。
**公開した番号は取り消しても再利用できない**ので、上げてから出す。

### 8.3 公開

- **初回だけ手で出す（パッケージごとに）。** Trusted Publishing は npmjs.com 上のパッケージの設定画面で登録するため、
  パッケージがまだ無いうちは設定できない。`npm login` してから
  `npm publish out/npm/docpresenter --access public`（作図側は `out/npm/docpresenter-dgm`）。
- **2 回目からは CI。** npmjs.com の各パッケージ → Settings → Trusted publishing に GitHub Actions を登録する
  （Organization or user: `Rintaro-Sugishita`、Repository: `DocPresenter`、Workflow filename: `npm.yml`、Environment: 空欄）。
  以後 `cli-v<版>`（docpresenter）か `dgm-v<版>`（docpresenter-dgm）のタグを push すると
  [`.github/workflows/npm.yml`](../.github/workflows/npm.yml) が版とタグの一致を確かめて publish する。手動で動かすと、
  npm にまだ無い版のほうを出す。リポジトリが public なので provenance も付く。トークンは保存しない。
- **プレリリース。** 版に `-` 付きの部分を持たせる（`0.2.0-rc.1`、タグは `cli-v0.2.0-rc.1`）と、CI は dist-tag
  `latest` ではなく **`next`** で publish する。`npm install docpresenter` は最後の正式版のままで、
  `npm install docpresenter@next`（または `@0.2.0-rc.1`）と明示した人だけが入れる。確かめ終えたら `-rc` を外した版で出し直す。

## 9. VS Code 拡張の Marketplace 公開

DocPresenter と DocPresenter Diagram は**同じ版**で出す（2026-12-09）。

### 9.1 正式版とプレリリース

Marketplace の版は **major.minor.patch だけ**で、`-rc.1` のような後ろ書きを受け付けない。正式版とプレリリースは
同じ番号を使えないので、**minor の偶奇**で分ける（VS Code の公式の推奨どおり）。

| minor | 例 | 出し方 | 届く人 |
|---|---|---|---|
| 偶数 | `0.2.8`、`0.4.0` | 正式版 | 全員 |
| 奇数 | `0.3.0`、`0.3.1` | プレリリース（`vsce --pre-release`） | 拡張の画面で「Switch to Pre-Release Version」を選んだ人だけ |

- プレリリースを選んだ人には、**正式版とプレリリースのうち番号の大きいほう**が入る。
  なので確かめ終えたら、次の偶数（`0.3.x` を試したなら `0.4.0`）で正式版を出す。
- 自分（会社の機械）で試すだけなら、Marketplace を通さずに、手元で `tools\package-vscode.bat` で作った `.vsix` を
  「Install from VSIX...」で入れてもよい（CI は `.vsix` を成果物として残さない）。

### 9.2 手順

1. 2 つの `package.json`（`packages/app-vscode`・`packages/app-vscode-diagram`）の `version` を同じ番号に上げてコミットする。
   **プレリリースは `release-<版>` ブランチに集め、main には正式版を出すときにだけ入れる**（例: 0.3.2 は
   `release-0.3.2` に PR をマージし、main は 0.3.1 のまま）。正式版は main に入れる。
   `tools\bump-version.cmd` がこの 2 つと `package-lock.json` を書き換える（引数なしなら正式版かプレリリースかを聞き、
   minor の偶奇に合う次の版にする。`release` / `pre` / `major` / `X.Y.Z` でも指定できる）。
2. `ext-v<版>` のタグを push する。[`.github/workflows/vscode.yml`](../.github/workflows/vscode.yml) が
   タグと両方の版の一致・書式を確かめ、テスト・ビルド・`.vsix` 化をして、作図側 → 文書側の順に publish する
   （文書側の拡張パックが作図側を名指しするため）。minor が奇数ならプレリリースになる。
   途中で落ちても `--skip-duplicate` なので、そのまま再実行できる。
   `tools\tag-release.cmd` がタグを付けて push する。fetch した `origin/main` と `origin/release-*` の版を並べ、
   まだタグの無い版のうちいちばん大きいもの（同じ版なら main）のコミットに付ける。手元のブランチは問わない。
   `--branch <名前>` でブランチを決め打ちできる。2 つの版の不一致・タグの無い版が無いときは止まり、
   push の前に確認を求める。`--dry-run` で表示だけ。

手元で `.vsix` を作るだけなら従来どおり `tools\package-vscode.bat`。

### 9.3 Trusted Publishing の設定（初回だけ）

トークンは保存しない。CI は GitHub の OIDC トークンを Marketplace の短命な資格情報に交換して publish する（`vsce publish --oidc`、
`@vscode/vsce` 4.1 以降）。Marketplace の発行者管理ページ（publisher `rintaro-sugishita`）→ Trusted Publishing に GitHub Actions を登録する
（Owner: `Rintaro-Sugishita`、Repository: `DocPresenter`、Workflow: `vscode.yml`、Environment: 空欄）。
拡張はどちらも既に Marketplace にあるので、npm（§8.3）と違って初回を手で出す必要はない。
