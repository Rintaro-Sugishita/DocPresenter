# Known issues / 既知の不具合

Defects we know about and have not fixed yet, newest first. An entry is added
as soon as a defect is known — before it is fixed, and even if a release goes
out with it — and removed once a release fixes it.

分かっていて、まだ直していない不具合です（新しい順）。不具合が分かった時点で追加し、
直していなくてもリリースする場合は必ずここに載せます。直した版を出したら消します。

| Since / 発生した版 | Affects / 対象 | What happens / 症状 | Workaround / 回避策 |
|---|---|---|---|
| 0.1.1 | VS Code: the document view / 文書ビュー | Opening a document is slow in a workspace with many `.md` or `.xlsx` files (a project's READMEs, agent skills, vendored libraries, spreadsheets): every `.md` and every `.xlsx` in the workspace was read one by one and handed to the view, whether the document takes it in or not. Since 0.2.0 DocPresenter Diagram also searched the whole workspace for `icons.yml` whenever a window opened. Fixed on the development branch; not released yet. / `.md` や `.xlsx` の多いワークスペース（プロジェクトの README、エージェント向けスキル、同梱ライブラリ、表計算ファイルなど）で文書を開くのが遅い。取り込むかどうかに関係なく、ワークスペースの `.md` と `.xlsx` をすべて 1 つずつ読んでビューに渡していたため。0.2.0 からは DocPresenter Diagram がウィンドウを開くたびに `icons.yml` をワークスペース全体から探していた。開発ブランチで修正済み、未リリース。 | Open the folder that holds the documents, not the whole project. / プロジェクト全体ではなく、文書のフォルダを開く。 |
| 0.2.0 | VS Code: the document view / 文書ビュー | Redrawing a long document with many drawings or annotated screenshots (on opening, on every edit, when a file changes) takes much longer than in 0.1.9: each figure made the browser lay the whole page out again, and 0.2.0 added a second such layout for every screenshot with callouts. Fixed on the development branch; not released yet. / 図や注釈付きスクリーンショットの多い長い文書で、描き直し（開く・編集する・ファイルが変わる）が 0.1.9 より大幅に遅い。図 1 つごとにページ全体のレイアウトが走り、0.2.0 で注釈付きスクリーンショットごとにもう 1 回増えたため。開発ブランチで修正済み、未リリース。 | Split a long document into several, or show fewer figures per document. / 長い文書を分ける。 |

Found one? Please open an issue: <https://github.com/Rintaro-Sugishita/DocPresenter/issues>
見つけたら Issue でお知らせください。
