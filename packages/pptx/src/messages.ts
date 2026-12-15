// The PPTX writer's words. See packages/base/src/i18n.ts for how messages work.

import { defineMessages } from '@docpresenter/base';

export const PPTX_MESSAGES = defineMessages({
  'pptx.part': '部品の絵はまだ PPTX に出力できません: {id}',
  'pptx.tabs': 'タブの見出しはまだ PPTX に出力できません: {id}',
  'pptx.scroll': 'スクロールの印はまだ PPTX に出力できません: {id}',
  'pptx.unnamed': 'スライド {index}: どの図から作成されたか特定できません（名前が失われています）',
  'pptx.unread': 'スライド {index}: PowerPoint で追加された「{name}」は取り込めません（グラフ・SmartArt・図形・画像などは、文書や図のファイルで修正してください）',
}, {
  'pptx.part': 'Part pictures cannot go into PPTX yet: {id}',
  'pptx.tabs': 'Tab headings cannot go into PPTX yet: {id}',
  'pptx.scroll': 'Scroll marks cannot go into PPTX yet: {id}',
  'pptx.unnamed': 'Slide {index}: cannot tell which diagram it was made from (its name was lost)',
  'pptx.unread': 'Slide {index}: "{name}" added in PowerPoint cannot be read back (a chart, SmartArt, shape or picture has to be changed in the document or the diagram)',
});
