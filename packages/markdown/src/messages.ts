// The document engine's words. See packages/base/src/i18n.ts for how messages work.
//
// Two kinds live here. Diagnostics are for the author, like any other UI.
// The rest — 図 and 表 in a reference, 節, the diff legend — end up in the
// document itself; they follow the locale of whoever builds it
// (design/decisions.md).

import { defineMessages } from '@docpresenter/base';

export const MARKDOWN_MESSAGES = defineMessages({
  // --- reading -----------------------------------------------------------------
  'markdown.parse.separatorNeedsBlank': '`---` の前には空行が必要です（setext 見出しと区別できないためです）',
  'markdown.parse.unclosedFrontmatter': 'frontmatter が閉じられていません',
  'markdown.table.noGrid': '表のグリッドが見つかりません',
  'markdown.table.unreadableLine': '解釈できない行があります: {text}',
  'markdown.table.badDelimiter': '区切り行が正しくありません',
  'markdown.table.noCellAbove': "'{mark}' の上に結合できるセルがありません（{column} 列目）",
  'markdown.table.noCellLeft': "'{mark}' の左に結合できるセルがありません（{column} 列目）",

  // --- resolving -------------------------------------------------------------------
  'markdown.cycle': '参照が循環しています: {chain}',
  'markdown.missing': '参照先が見つかりません: {target}',
  'markdown.unreadable': '{target} を読み込めません: {message}',
  'markdown.duplicateLabel': "ラベル '{label}' が重複しています",
  'markdown.unknownAttribute': "不明な属性 '{name}' は無視されます",
  'markdown.kindMismatch': "ラベル '{label}' の種別が参照先 '{path}' と一致しません",
  'markdown.missingImage': '取り込めなかった画像があります: {path}',
  'markdown.missingRange': '名前付き範囲が見つかりません: {rows}',

  // --- renaming a figure -------------------------------------------------------------
  'markdown.figure.notFound': 'この図表の取り込み行が見つかりません（文書が変更された可能性があります）',
  'markdown.figure.badLabel': "ラベル '{label}' は使用できません（英数字・-・_ で構成し、fig- などで始めてください）",
  'markdown.figure.wrongPrefix': "ラベル '{label}' は {prefix}- で始めてください",
  'markdown.figure.labelTaken': "ラベル '{label}' は、この文書の別の箇所で使用されています",
  'markdown.figure.labelInUse': "ラベル '{label}' は本文の {count} か所から参照されているため、削除できません",
  'markdown.figure.badPath': "ファイル名 '{path}' は使用できません",

  // --- in the document -----------------------------------------------------------------
  'markdown.noun.figure': '図 {number}',
  'markdown.noun.table': '表 {number}',
  'markdown.noun.section': '{number} 節',
  'markdown.untitledSheet': 'シート {index}',
  'markdown.diff.added': '追加',
  'markdown.diff.changed': '変更',
  'markdown.diff.removed': '削除',
  'markdown.diff.from': '{from} からの変更',
  'markdown.diff.goneColumns': '削除した列:',
  'markdown.diff.goneParts': '図から削除:',
  'markdown.code.text': 'テキスト',
  'markdown.cover.document': '文書番号',
  'markdown.cover.version': '版',
  'markdown.cover.status': '状態',
  'markdown.cover.author': '作成者',
  'markdown.cover.updated': '更新日',
  'markdown.cover.sheet': '表紙',
}, {
  'markdown.parse.separatorNeedsBlank': '`---` needs a blank line before it (otherwise it reads as a setext heading)',
  'markdown.parse.unclosedFrontmatter': 'The frontmatter is not closed',
  'markdown.table.noGrid': 'No table grid found',
  'markdown.table.unreadableLine': 'Cannot read this line: {text}',
  'markdown.table.badDelimiter': 'The delimiter row is not right',
  'markdown.table.noCellAbove': "No cell above to merge '{mark}' into (column {column})",
  'markdown.table.noCellLeft': "No cell to the left to merge '{mark}' into (column {column})",

  'markdown.cycle': 'References go round in a circle: {chain}',
  'markdown.missing': 'Reference not found: {target}',
  'markdown.unreadable': 'Cannot read {target}: {message}',
  'markdown.duplicateLabel': "The label '{label}' is used twice",
  'markdown.unknownAttribute': "The unknown attribute '{name}' is ignored",
  'markdown.kindMismatch': "The kind of label '{label}' does not match '{path}'",
  'markdown.missingImage': 'An image could not be brought in: {path}',
  'markdown.missingRange': 'Named range not found: {rows}',

  'markdown.figure.notFound': "This figure's import line is gone (the document may have changed)",
  'markdown.figure.badLabel': "The label '{label}' cannot be used (letters, digits, - and _, starting with fig- or the like)",
  'markdown.figure.wrongPrefix': "The label '{label}' must start with {prefix}-",
  'markdown.figure.labelTaken': "The label '{label}' is already used elsewhere in this document",
  'markdown.figure.labelInUse': "The label '{label}' is referred to {count} times in the text, so it cannot be removed",
  'markdown.figure.badPath': "The file name '{path}' cannot be used",

  'markdown.noun.figure': 'Figure {number}',
  'markdown.noun.table': 'Table {number}',
  'markdown.noun.section': 'Section {number}',
  'markdown.untitledSheet': 'Sheet {index}',
  'markdown.diff.added': 'Added',
  'markdown.diff.changed': 'Changed',
  'markdown.diff.removed': 'Removed',
  'markdown.diff.from': 'Changes since {from}',
  'markdown.diff.goneColumns': 'Removed columns:',
  'markdown.diff.goneParts': 'Removed from the drawing:',
  'markdown.code.text': 'Text',
  'markdown.cover.document': 'Document No.',
  'markdown.cover.version': 'Version',
  'markdown.cover.status': 'Status',
  'markdown.cover.author': 'Author',
  'markdown.cover.updated': 'Updated',
  'markdown.cover.sheet': 'Cover',
});

export const md = MARKDOWN_MESSAGES.phrase;
