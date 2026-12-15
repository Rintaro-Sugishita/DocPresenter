// The command line's words, shared by dgm and docpresenter. See
// packages/base/src/i18n.ts for how messages work.

import { defineMessages } from '@docpresenter/base';

export const CLI_MESSAGES = defineMessages({
  'cli.unknownOption': '不明なオプションです: {option}',
  'cli.noValue': '{option} は値を取りません',
  'cli.needsValue': '{option} には値が必要です',
  'cli.noCommand': 'コマンドを指定してください（{name} --help で一覧を表示します）',
  'cli.unknownCommand': '不明なコマンドです: {command}（{name} --help で一覧を表示します）',
  'cli.rootMissing': 'ワークスペースのフォルダがありません: {path}',
  'cli.pathMissing': '見つかりません: {path}',
  'cli.outsideRoot': '{path} はワークスペース（{root}）の外にあります。--root でワークスペースを指定してください',
  'cli.collision': '{first} と {second} の書き出し先がどちらも {file} になります。--flat を外すか、別々に書き出してください',
  'cli.unknownFormat': '不明な形式です: {format}（指定できるのは {known}）',
  'cli.formatMismatch': '{path} は {format} に書き出せません（書き出せるのは {allowed}）',
  'cli.notDrawing': '{path} は図（.dgm）ではありません',
  'cli.badLang': '--lang は ja か en で指定してください: {value}',
  'cli.badScale': '--scale は正の数で指定してください: {value}',
  'cli.noChromium': 'PNG と PDF の出力に使う Chromium 系ブラウザが見つかりません。Chrome か Edge をインストールするか、--chromium <path> で場所を指定してください（環境変数 DOCPRESENTER_CHROMIUM でも指定できます）',
  'cli.chromiumMissing': '指定された Chromium が見つかりません: {path}',
  'cli.nothing': '対象のファイルがありません',
  'cli.parts': '{path} は部品の定義のため、画像には変換できません',
  'cli.overlaySvg': '{path} は画面キャプチャへの注釈のため、SVG には変換できません（PNG には変換できます）',
  'cli.wrote': '{file}（{source} → {format}、{size} KB）',
  'cli.failed': '{path}: {format} に書き出せませんでした: {message}',
  'cli.exportSummary': '{written} 件を書き出しました。失敗 {failed} 件',
  'cli.label.error': 'エラー',
  'cli.label.warning': '警告',
  'cli.label.info': '情報',
  'cli.checkDrawings': '図 {drawings} 件を検証しました。エラー {errors} 件、警告 {warnings} 件（書き出しは行っていません）',
  'cli.format.formatted': '{path} を整形しました',
  'cli.format.needed': '{path} は整形されていません',
  'cli.format.summaryWrite': '図 {count} 件のうち、整形 {changed} 件、読み込めないもの {failed} 件',
  'cli.format.summary': '図 {count} 件のうち、整形が必要なもの {changed} 件、読み込めないもの {failed} 件',
  'cli.items.synced': '{table} を {path} に合わせて更新しました',
  'cli.items.created': '{table} を {path} から作成し、関連付けました',
  'cli.items.linked': '{path} に、既存の {table} を関連付けました',
  'cli.items.needed': '{table} は {path} と一致していません',
  'cli.items.summaryWrite': '項目一覧のある画面 {count} 件のうち、表を更新したもの {changed} 件、読み込めないもの {failed} 件',
  'cli.items.summary': '項目一覧のある画面 {count} 件のうち、表の更新が必要なもの {changed} 件、読み込めないもの {failed} 件',
  'cli.dryRun': '（--write を付けると書き込みます）',
  'cli.new.needsPath': '作成するファイルのパスを指定してください',
  'cli.new.onePath': '一度に作成できるのは 1 つだけです',
  'cli.new.exists': '{path} は既に存在します。上書きはしません',
  'cli.new.badKind': '--kind は flow・swim・free・screen のいずれかで指定してください: {value}',
  'cli.new.made': '{path} を作成しました',
  'cli.name.empty': '名前が空です',
  'cli.name.characters': '「{name}」にはファイル名に使用できない文字が含まれています（\\ : * ? " < > |）',
  'cli.name.reserved': '「{name}」は Windows の予約名のため使用できません',
  'cli.name.ending': '「{name}」は空白かピリオドで始まるか終わるため、使用できません',
  'cli.help.dgm': `dgm — .dgm の図の書き出し・検証・整形

使い方:
  dgm export [<ファイル|フォルダ>...] [--to svg,png] [--out <dir>] [--flat]
  dgm check  [<ファイル|フォルダ>...] [--strict]
  dgm format [<ファイル|フォルダ>...] [--write] [--check]
  dgm items  [<ファイル|フォルダ>...] [--write] [--check] [--create]
  dgm new    <ファイル> [--kind flow|swim|free|screen]

  ファイルとフォルダはいくつでも指定でき、フォルダを指定すると中の .dgm をすべて対象にします。
  何も指定しなければワークスペース全体が対象です。

export:
  -t, --to <形式>        svg・png（カンマ区切りか、繰り返し指定）。既定は svg
  -o, --out <dir>        書き出し先。既定はワークスペースの out/build/
      --flat             フォルダ構成を保持せず、書き出し先の直下に置く
      --scale <n>        PNG の拡大率（既定 2）
      --background <色>  PNG の背景（既定 white。transparent で透明）
      --chromium <path>  PNG の描画に使うブラウザ（既定はこの PC の Chrome / Edge）
check:
      --strict           警告がある場合も終了コード 1 にする
format:
      --write            ファイルを書き換える（指定しなければ、整形が必要な図を一覧表示するだけ）
      --check            整形が必要な図があれば終了コード 1 にする（CI 向け）
items:                   画面の項目一覧（items "….table"）に、画面の項目を画面の順序で並べる
      --write            表を書き換える（指定しなければ、一致していない表を一覧表示するだけ）
      --check            一致していない表があれば終了コード 1 にする（CI 向け）
      --create           項目一覧のない画面に、同じ場所に <画面>-items.table を作成して関連付ける（書き込む）
new:                     新しい図を作成する（既存のファイルは上書きしない）
      --kind flow|swim|free|screen
                         自動配置の図・自由配置の図・項目一覧付きの画面のいずれか（既定 flow）

共通:
      --root <dir>       ワークスペースのルート（既定は .docpresenter/ か .git があるフォルダ）
      --lang ja|en       表示言語（既定はこの PC の言語設定）
      --json             結果を JSON で出力する
  -q, --quiet            結果の概要とエラーだけを出力する
  -h, --help             このヘルプを表示する
  -v, --version          バージョンを表示する

終了コード: 0 成功、1 内容の問題、2 使い方の誤り`,
}, {
  'cli.unknownOption': 'Unknown option: {option}',
  'cli.noValue': '{option} takes no value',
  'cli.needsValue': '{option} needs a value',
  'cli.noCommand': 'Name a command (see {name} --help)',
  'cli.unknownCommand': 'Unknown command: {command} (see {name} --help)',
  'cli.rootMissing': 'No such workspace folder: {path}',
  'cli.pathMissing': 'Not found: {path}',
  'cli.outsideRoot': '{path} is outside the workspace ({root}). Name the workspace with --root',
  'cli.collision': '{first} and {second} would both be written to {file}. Leave out --flat, or export them separately',
  'cli.unknownFormat': 'Unknown format: {format} (one of {known})',
  'cli.formatMismatch': '{path} cannot be exported as {format} (only {allowed})',
  'cli.notDrawing': '{path} is not a drawing (.dgm)',
  'cli.badLang': '--lang is ja or en: {value}',
  'cli.badScale': '--scale is a positive number: {value}',
  'cli.noChromium': 'No Chromium-based browser was found to draw PNGs and PDFs with. Install Chrome or Edge, or name one with --chromium <path> (or DOCPRESENTER_CHROMIUM)',
  'cli.chromiumMissing': 'The Chromium named is not there: {path}',
  'cli.nothing': 'Nothing to work on',
  'cli.parts': '{path} defines parts, so it has no picture',
  'cli.overlaySvg': '{path} annotates a screenshot, so it has no SVG (it has a PNG)',
  'cli.wrote': '{file} ({source} → {format}, {size} KB)',
  'cli.failed': '{path}: could not be exported as {format}: {message}',
  'cli.exportSummary': 'Exported {written}; {failed} failed',
  'cli.label.error': 'error',
  'cli.label.warning': 'warning',
  'cli.label.info': 'info',
  'cli.checkDrawings': 'Checked {drawings} drawings: {errors} errors, {warnings} warnings (nothing was written)',
  'cli.format.formatted': 'Formatted {path}',
  'cli.format.needed': '{path} is not formatted',
  'cli.format.summaryWrite': '{count} drawings: {changed} formatted, {failed} unreadable',
  'cli.format.summary': '{count} drawings: {changed} to format, {failed} unreadable',
  'cli.items.synced': 'Matched {table} to {path}',
  'cli.items.created': 'Made {table} from {path} and gave it to the screen',
  'cli.items.linked': 'Gave {path} the {table} that was already there',
  'cli.items.needed': '{table} does not match {path}',
  'cli.items.summaryWrite': '{count} screens with an item table: {changed} tables matched, {failed} unreadable',
  'cli.items.summary': '{count} screens with an item table: {changed} tables to match, {failed} unreadable',
  'cli.dryRun': '(add --write to write it)',
  'cli.new.needsPath': 'Name the file to make',
  'cli.new.onePath': 'Only one can be made at a time',
  'cli.new.exists': '{path} is already there; nothing is written over',
  'cli.new.badKind': '--kind is flow, swim, free or screen: {value}',
  'cli.new.made': 'Made {path}',
  'cli.name.empty': 'The name is empty',
  'cli.name.characters': '“{name}” has characters no file name can (\\ : * ? " < > |)',
  'cli.name.reserved': '“{name}” is a name Windows keeps for itself',
  'cli.name.ending': '“{name}” starts or ends with a space or a period',
  'cli.help.dgm': `dgm — export, check and format .dgm drawings

Usage:
  dgm export [<file|folder>...] [--to svg,png] [--out <dir>] [--flat]
  dgm check  [<file|folder>...] [--strict]
  dgm format [<file|folder>...] [--write] [--check]
  dgm items  [<file|folder>...] [--write] [--check] [--create]
  dgm new    <file> [--kind flow|swim|free|screen]

  Name any number of files and folders; a folder means every .dgm in it.
  Nothing named means the whole workspace.

export:
  -t, --to <format>      svg, png (comma-separated, or repeated). svg when absent
  -o, --out <dir>        Where to write. The workspace's out/build/ when absent
      --flat             Put every file straight in the folder, not in the sources' folders
      --scale <n>        PNG scale (2 when absent)
      --background <c>   PNG background (white when absent; transparent for none)
      --chromium <path>  The browser PNGs are drawn with (this machine's Chrome or Edge when absent)
check:
      --strict           Exit with 1 on warnings too
format:
      --write            Rewrite the files (without it, only list the drawings to format)
      --check            Exit with 1 when a drawing is not formatted (for CI)
items:                   List a screen's items in its item table (items "….table"), in the screen's order
      --write            Rewrite the tables (without it, only list the tables that do not match)
      --check            Exit with 1 when a table does not match (for CI)
      --create           Give a screen with no item table one beside it, <screen>-items.table (writes)
new:                     Make a new drawing (never over a file that is there)
      --kind flow|swim|free|screen
                         Laid out from its arrows, drawn where shapes are put, or a screen with its item table (flow when absent)

Common:
      --root <dir>       The workspace root (the folder with .docpresenter/ or .git when absent)
      --lang ja|en       The language to talk in (this machine's when absent)
      --json             Write the result as JSON
  -q, --quiet            Write only the summary and what went wrong
  -h, --help             This help
  -v, --version          The version

Exit codes: 0 success, 1 a problem in the files, 2 a mistake in the command`,
});

export type CliMessage = (typeof CLI_MESSAGES.ids)[number];
