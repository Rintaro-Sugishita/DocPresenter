// docpresenter's own words; what it shares with dgm is in
// packages/dgm/src/messages.ts. See packages/base/src/i18n.ts.

import { defineMessages } from '@docpresenter/base';

export const DOC_MESSAGES = defineMessages({
  'doc.unsupported': '{path} は対象外です（.md・.dgm・.table を指定してください）',
  'doc.table.removed': '削除しました: {file}（{source} がなくなったため）',
  'doc.table.wouldRemove': '{file} は {source} がなくなったため削除できます（--no-prune が指定されているため残しています）',
  'doc.table.edited': '{file} は {source} がなくなりましたが、書き出した後に変更されているため削除しません',
  'doc.table.summary': '表: 書き出し {written} 件、変更なしでスキップ {skipped} 件、削除 {removed} 件、失敗 {failed} 件',
  'doc.table.notIgnored': '{ledger} が git で管理され、.gitignore で除外されていません。書き出しの台帳は各ワークスペース固有のものなので、.gitignore に {name} を追加してください',
  'doc.table.stdoutOne': '-o - で標準出力に書き出せるのは、出力が 1 ファイルの場合だけです（表を 1 つ指定するか、--bundle を付けてください）',
  'doc.table.stdoutTables': '-o - で標準出力に書き出せるのは表（.table）だけです',
  'doc.table.optionsWithoutTable': '{option} は表（.table）を書き出す場合にのみ使用できます',
  'doc.noOutput': '{path} には output: がないため、--to で形式を指定してください',
  'doc.noFont': 'PDF に埋め込む日本語フォントが見つかりません。--font <ttf/ttc のパス> で指定してください（環境変数 DOCPRESENTER_FONT でも指定できます）',
  'doc.fontMissing': '指定されたフォントを読み込めません: {path}',
  'doc.badShowRemoved': '--show-removed は none か strike で指定してください: {value}',
  'doc.noPdf': 'PDF を書き出せません: {message}',
  'doc.noMermaid': 'Mermaid の図をスライドに描画できません: {message}',
  'doc.fetched': '取得 {address}（{size} KB）',
  'doc.pdfReport': '{pages} ページ、{font}',
  'doc.missingGlyphs': '欠落文字 {count}',
  'doc.checked': '文書 {documents}・図 {drawings}・表 {tables} を検証しました。エラー {errors} 件、警告 {warnings} 件（書き出しは行っていません）',
  'doc.index.written': '{path} にインデックスを書き出しました（文書 {documents}・参照 {references}・指摘 {reviews}）',
  'doc.index.noPaths': 'index はワークスペース全体を読みます。ファイルやフォルダは指定できません（ワークスペースは --root で指定します）',
  'doc.import.nothing': 'import には .pptx か .pdf を指定してください',
  'doc.import.unsupported': '{path} は取り込めません（.pptx か .pdf を指定してください）',
  'doc.import.unchanged': '{path}: 変更なし',
  'doc.import.changed': '{path}: {changes}',
  'doc.import.pdf': '== {pdf}（文書 {document}、文書番号 {number}）',
  'doc.import.pdfNoMap': '== {pdf}（DocPresenter の対応表がないため、指摘は位置を持たない orphaned として取り込みます）',
  'doc.import.ours': 'PDF に含めていた指摘と回答 {count} 件は取り込みません',
  'doc.import.reply': '{round} #{id} への返信: {body}',
  'doc.import.nowhere': '（位置不明）',
  'doc.import.noRound': '{round} がないため、返信 {count} 件を追加できません',
  'doc.import.replies': '{round}: 返信 {added} 件を追加（スキップ {skipped} 件）',
  'doc.import.added': '{into}: {added} 件を追加（取り込み済みのためスキップ {skipped} 件）',
  'doc.import.round': '{stem} へのレビュー',
  'doc.title.needed': '--title で文書のタイトルを指定してください',
  'doc.number.both': '--number と --series は同時に指定できません',
  'doc.number.empty': '文書番号が空です',
  'doc.number.taken': '文書番号 {number} は {path} で使用されています',
  'doc.init.noPaths': 'init にはパスを指定できません。場所は --root で指定してください',
  'doc.init.noGuide': '同梱の記法ガイド（init/guide.md）が見つかりません。npm run build:cli を実行してください',
  'doc.init.made': '作成 {path}',
  'doc.init.appended': '追記 {path}',
  'doc.init.updated': '更新 {path}',
  'doc.init.kept': '変更なし {path}',
  'doc.init.done': 'ワークスペースを準備しました（作成 {made} 件、更新 {updated} 件、追記 {appended} 件、変更なし {kept} 件）。最初の文書は {document}（文書番号 {number}）です',
  'doc.init.doneNoDocument': 'ワークスペースを準備しました（作成 {made} 件、更新 {updated} 件、追記 {appended} 件、変更なし {kept} 件）。文書が既にあるため、最初の文書は作成していません（--name で作成できます）',
  'doc.new.what': 'new の後に doc か diagram を指定してください',
  'doc.new.made': '{path} を作成しました（文書番号 {number}）',
  'doc.new.noTemplate': 'ひな形 {name} がありません（使用できるのは {known}）',
  'doc.help': `docpresenter — 設計書の書き出し・検証・整形・取り込み

使い方:
  docpresenter export [<ファイル|フォルダ>...] [--to <形式>[,<形式>...]] [--out <dir>] [--flat]
  docpresenter check  [<ファイル|フォルダ>...] [--strict]
  docpresenter format [<ファイル|フォルダ>...] [--write] [--check]
  docpresenter index  [--out <file>]
  docpresenter import <file.pptx|file.pdf>... [--write] [--into <reviews/x.review.yml>]
  docpresenter init   --title <タイトル> [--name <名前>] [--number <番号> | --series <接頭辞>]
  docpresenter new doc <ファイル> --title <タイトル> [--number <番号> | --series <接頭辞>] [--template <ひな形>]
  docpresenter new diagram <ファイル> [--kind flow|swim|free|screen]

  ファイルとフォルダはいくつでも指定できます。何も指定しなければワークスペース全体が対象です。
  フォルダを指定した場合、対象となる .md は output: を持つ文書だけです（部品の .md は書き出しません）。

export:
  -t, --to <形式>        .md は html・pdf・pptx、.dgm は svg・png、.table は json・csv・tsv・xlsx
                         （カンマ区切りか、繰り返し指定）。指定しなければ .md は frontmatter の output: のとおり、
                         .dgm は svg、.table は json。フォルダ内の .table は --to に表の形式がある場合のみ
  -o, --out <dir>        書き出し先。既定はワークスペースの out/build/（フォルダ構成を保持）。- で標準出力（表 1 つの場合）
      --flat             フォルダ構成を保持せず、書き出し先の直下に置く
      --chromium <path>  PDF と PNG の描画に使うブラウザ（既定はこの PC の Chrome / Edge）
      --font <path>      PDF に埋め込むフォント（既定はこの PC の日本語フォント）
      --scale <n>        PNG の拡大率（既定 2）
      --background <色>  PNG の背景（既定 white。transparent で透明）
      --diff-from <rev|dir>   指定した版からの変更箇所に印を付ける
      --show-removed none|strike  削除箇所の表示方法
      --no-review-notes  PDF に指摘と回答を含めない（納品用）
      --no-diagram-notes 図の注釈（style の note:）を出力に含めない
      --paper-width      HTML を開いたときの幅を、ブラウザの幅ではなく用紙の幅にする
      --range <名前>     表の名前付き範囲の行だけを書き出す
      --raw              表のセルの文字を、記法を除かずにそのまま出力する
      --bundle           表の JSON を 1 つのファイル（tables.json）にまとめる
      --force            変更のない表も書き出す（既定では台帳 .table-export.json をもとに、変更された表だけ）
      --no-prune         なくなった表の書き出し結果を削除せず、一覧表示だけにする
      --no-bom           表の CSV・TSV の先頭に BOM を付けない
check:
      --strict           警告がある場合も終了コード 1 にする
index:                   ワークスペース全体の文書・ラベル・参照・レビューの指摘を JSON で出力する（プログラム向け）
  -o, --out <file>       書き出すファイル（指定しないか - なら標準出力）
format:                  .dgm を決まった形式に整形する
      --write            ファイルを書き換える（指定しなければ、整形が必要な図を一覧表示するだけ）
      --check            整形が必要な図があれば終了コード 1 にする（CI 向け）
import:                  .pptx は修正を図に取り込み、.pdf は注釈を指摘として取り込む
      --write            書き込む（指定しなければ、書き込む内容を表示するだけ）
      --into <file>      新しい指摘を追加するレビューファイル（.pdf の場合）
init:                    ワークスペースを準備する（VS Code の「ワークスペースを初期化」と同じ。既存のファイルは上書きしない）
      --title <タイトル> 最初の文書のタイトル（最初の文書を作成する場合は必須）
      --name <名前>      最初の文書のファイル名。docs/ に作成する（既定 design）。文書が既にあるワークスペースでは、
                         これを指定した場合のみ最初の文書を作成する
new doc:                 文書と改訂履歴をひな形から作成する（.docpresenter/templates/ があればそれを使用。--template minutes で議事録）
      --title <タイトル> タイトル（必須）
      --number <番号>    文書番号。既に使用されている場合はエラー
      --series <接頭辞>  その系列の次の番号を採番する（新しい系列なら 001）。どちらもなければ最も多い系列の次の番号
new diagram:
      --kind flow|swim|free|screen
                         自動配置の図・自由配置の図・項目一覧付きの画面のいずれか（既定 flow）

共通:
      --root <dir>       ワークスペースのルート（既定は .docpresenter/ か .git があるフォルダ）
      --lang ja|en       表示と、書き出す文書の見出しの言語（既定はこの PC の言語設定）
      --json             結果を JSON で出力する
  -q, --quiet            結果の概要とエラーだけを出力する
  -h, --help             このヘルプを表示する
  -v, --version          バージョンを表示する

終了コード: 0 成功、1 内容の問題、2 使い方の誤り`,
}, {
  'doc.unsupported': '{path} cannot be used here (name .md, .dgm and .table files)',
  'doc.table.removed': 'Removed {file} ({source} is gone)',
  'doc.table.wouldRemove': '{file} can go, since {source} is gone (kept because of --no-prune)',
  'doc.table.edited': '{source} is gone, but {file} was changed after it was written, so it is kept',
  'doc.table.summary': 'Tables: {written} written, {skipped} skipped as unchanged, {removed} removed, {failed} failed',
  'doc.table.notIgnored': '{ledger} is in Git and not in .gitignore. The export ledger belongs to this working copy: add {name} to .gitignore',
  'doc.table.stdoutOne': '-o - writes to standard output only when there is one file to write (name one table, or add --bundle)',
  'doc.table.stdoutTables': '-o - writes only tables (.table) to standard output',
  'doc.table.optionsWithoutTable': '{option} is only for writing tables (.table) out',
  'doc.noOutput': '{path} has no output:, so name the formats with --to',
  'doc.noFont': 'No Japanese font was found to embed in the PDF. Name one with --font <path to a ttf/ttc> (or DOCPRESENTER_FONT)',
  'doc.fontMissing': 'The font named cannot be read: {path}',
  'doc.badShowRemoved': '--show-removed is none or strike: {value}',
  'doc.noPdf': 'Cannot write PDF: {message}',
  'doc.noMermaid': 'Cannot draw Mermaid diagrams for slides: {message}',
  'doc.fetched': 'Brought in {address} ({size} KB)',
  'doc.pdfReport': '{pages} pages, {font}',
  'doc.missingGlyphs': '{count} missing glyphs',
  'doc.checked': 'Checked {documents} documents, {drawings} drawings and {tables} tables: {errors} errors, {warnings} warnings (nothing was written)',
  'doc.index.written': 'Wrote the index to {path} ({documents} documents, {references} references, {reviews} review comments)',
  'doc.index.noPaths': 'index reads the whole workspace and takes no files or folders (name the workspace with --root)',
  'doc.import.nothing': 'Name the .pptx or .pdf files to import',
  'doc.import.unsupported': '{path} cannot be imported (name a .pptx or a .pdf)',
  'doc.import.unchanged': '{path}: unchanged',
  'doc.import.changed': '{path}: {changes}',
  'doc.import.pdf': '== {pdf} (document {document}, number {number})',
  'doc.import.pdfNoMap': '== {pdf} (no DocPresenter map, so its comments go in as orphaned, without a place)',
  'doc.import.ours': '{count} comments and answers the PDF was sent with are not taken in',
  'doc.import.reply': 'Reply to {round} #{id}: {body}',
  'doc.import.nowhere': '(no place)',
  'doc.import.noRound': '{round} is not there, so {count} replies cannot go in',
  'doc.import.replies': '{round}: {added} replies added ({skipped} left out)',
  'doc.import.added': '{into}: {added} added ({skipped} taken in before, left out)',
  'doc.import.round': 'Review of {stem}',
  'doc.title.needed': 'Give the document a title with --title',
  'doc.number.both': '--number and --series cannot be given together',
  'doc.number.empty': 'The document number is empty',
  'doc.number.taken': 'Document number {number} is taken by {path}',
  'doc.init.noPaths': 'init takes no paths; name the place with --root',
  'doc.init.noGuide': 'The shipped writing guide (init/guide.md) is missing; run npm run build:cli',
  'doc.init.made': 'Made {path}',
  'doc.init.appended': 'Added to {path}',
  'doc.init.updated': 'Updated {path}',
  'doc.init.kept': 'Kept {path}',
  'doc.init.done': 'The workspace is set up ({made} made, {updated} updated, {appended} added to, {kept} kept). The first document is {document} (number {number})',
  'doc.init.doneNoDocument': 'The workspace is set up ({made} made, {updated} updated, {appended} added to, {kept} kept). It has documents already, so no first document was made (--name makes one)',
  'doc.new.what': 'After new, say doc or diagram',
  'doc.new.made': 'Made {path} (number {number})',
  'doc.new.noTemplate': 'There is no template {name} (there are {known})',
  'doc.help': `docpresenter — export, check, format and import design documents

Usage:
  docpresenter export [<file|folder>...] [--to <format>[,<format>...]] [--out <dir>] [--flat]
  docpresenter check  [<file|folder>...] [--strict]
  docpresenter format [<file|folder>...] [--write] [--check]
  docpresenter index  [--out <file>]
  docpresenter import <file.pptx|file.pdf>... [--write] [--into <reviews/x.review.yml>]
  docpresenter init   --title <title> [--name <name>] [--number <n> | --series <prefix>]
  docpresenter new doc <file> --title <title> [--number <n> | --series <prefix>] [--template <name>]
  docpresenter new diagram <file> [--kind flow|swim|free|screen]

  Name any number of files and folders. Nothing named means the whole workspace.
  From a folder, only the .md files with an output: are exported (not the parts).

export:
  -t, --to <format>      html, pdf, pptx for .md; svg, png for .dgm; json, csv, tsv, xlsx for .table
                         (comma-separated, or repeated). Without it, .md as its output: says, .dgm as svg,
                         .table as json. A .table found in a folder only when --to names a table format
  -o, --out <dir>        Where to write. The workspace's out/build/ when absent (folders kept).
                         - for standard output (one table)
      --flat             Put every file straight in the folder, not in the sources' folders
      --chromium <path>  The browser PDFs and PNGs are drawn with (this machine's Chrome or Edge when absent)
      --font <path>      The font embedded in PDFs (this machine's Japanese font when absent)
      --scale <n>        PNG scale (2 when absent)
      --background <c>   PNG background (white when absent; transparent for none)
      --diff-from <rev|dir>   Mark what changed since that version
      --show-removed none|strike  How removed lines are shown
      --no-review-notes  Leave the review out of PDFs (a copy to deliver)
      --no-diagram-notes Leave the notes on drawings (note: in a style) out
      --paper-width      HTML as wide as the paper, not the browser window
      --range <name>     Only the rows of a table's named range
      --raw              Tables' cells as written, notation and all
      --bundle           Every table's JSON in one file (tables.json)
      --force            Write unchanged tables too (by default only what changed, by the ledger .table-export.json)
      --no-prune         List the outputs of tables that are gone instead of removing them
      --no-bom           No byte order mark at the start of a table's CSV or TSV
check:
      --strict           Exit with 1 on warnings too
index:                   The whole workspace's documents, labels, references and review comments as JSON (for programs)
  -o, --out <file>       The file to write. Standard output when absent or -
format:                  Put .dgm drawings into their canonical form
      --write            Rewrite the files (without it, only list the drawings to format)
      --check            Exit with 1 when a drawing is not formatted (for CI)
import:                  .pptx: read edited drawings back; .pdf: take annotations in as review comments
      --write            Write (without it, only show what would be written)
      --into <file>      The review file new comments go in (for .pdf)
init:                    Set the workspace up (as VS Code's "Set Up This Folder"; nothing there is written over)
      --title <title>    The first document's title (required when one is made)
      --name <name>      The first document's file name, in docs/ (design when absent). In a workspace
                         that has documents already, a first document is made only when this is given
new doc:                 A document and its revision history from the templates (.docpresenter/templates/ when there; --template minutes for minutes)
      --title <title>    Its title (required)
      --number <n>       Its number; refused when taken
      --series <prefix>  The next number of that series (001 for a new one). Without either, the next of the largest series
new diagram:
      --kind flow|swim|free|screen
                         Laid out from its arrows, drawn where shapes are put, or a screen with its item table (flow when absent)

Common:
      --root <dir>       The workspace root (the folder with .docpresenter/ or .git when absent)
      --lang ja|en       The language to talk and to label documents in (this machine's when absent)
      --json             Write the result as JSON
  -q, --quiet            Write only the summary and what went wrong
  -h, --help             This help
  -v, --version          The version

Exit codes: 0 success, 1 a problem in the files, 2 a mistake in the command`,
});

export type DocMessage = (typeof DOC_MESSAGES.ids)[number];
