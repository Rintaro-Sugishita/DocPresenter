// The minutes mode, on the VS Code shell's screen.
//
// A document whose front matter says `kind: minutes` is opened with a few
// buttons on the bar that writing in a meeting wants: the time, one more
// decision, one more action item. Each writes its line through the view, so
// Ctrl+Z takes it back, and opens it for typing. The page has no cover.

import { byteLength, type Locale } from '@docpresenter/base';
import { isMinutes, parseDocument } from '@docpresenter/markdown';
import type { SheetView } from '@docpresenter/editor';
import { addAction, addDecision, addTime, clockTime, SECTION_NAMES, type MinutesChange } from '../minutes.js';
import { VSCODE_MESSAGES } from '../messages.js';

export interface MinutesUiOptions {
  readonly view: () => SheetView | undefined;
  readonly locale: () => Locale;
  /** Whether the screen is reading rather than editing. */
  readonly reading: () => boolean;
}

export function createMinutesUi(options: MinutesUiOptions) {
  const group = document.querySelector<HTMLElement>('.dp-minutes');
  const status = document.querySelector<HTMLElement>('.dp-export-status');
  const t = () => VSCODE_MESSAGES.in(options.locale());
  let on = false;
  let said: ReturnType<typeof setTimeout> | undefined;

  const say = (message: string): void => {
    if (!status) return;
    status.textContent = message;
    if (said !== undefined) clearTimeout(said);
    said = setTimeout(() => { if (status.textContent === message) status.textContent = ''; }, 4000);
  };

  /** Writes a change worked out on the document's text, and opens its line. */
  function write(change: MinutesChange, description: string): void {
    const view = options.view();
    if (!view) return;
    const source = view.source;
    const at = (offset: number): number => byteLength(source.slice(0, offset));
    const written = source.slice(0, change.start) + change.text + source.slice(change.end);
    view.write(
      { span: { start: at(change.start), end: at(change.end) }, text: change.text, description },
      byteLength(written.slice(0, change.caret)),
    );
  }

  function run(what: string): void {
    const view = options.view();
    if (!view || options.reading()) return;
    if (what === 'time') {
      const time = clockTime(new Date());
      // A box open for typing: the time goes where its caret is.
      const box = document.activeElement;
      if (box instanceof HTMLTextAreaElement && box.classList.contains('dp-block-source')) {
        const text = `${time} `;
        if (!document.execCommand('insertText', false, text)) {
          box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end');
          box.dispatchEvent(new Event('input'));
        }
        return;
      }
      view.flush();
      write(addTime(view.source, time), t()('vscode.minutes.didTime'));
      return;
    }
    view.flush();
    const decision = what === 'decision';
    const change = decision ? addDecision(view.source) : addAction(view.source);
    if (!change) {
      const names: readonly string[] = SECTION_NAMES[decision ? 'decisions' : 'actions'];
      const english = options.locale() === 'en';
      say(t()('vscode.minutes.missing', { section: names[english ? (decision ? 1 : 2) : 0] ?? '' }));
      return;
    }
    write(change, t()(decision ? 'vscode.minutes.didDecision' : 'vscode.minutes.didAction'));
  }

  for (const button of group?.querySelectorAll<HTMLButtonElement>('button[data-minutes]') ?? []) {
    // The box being typed in keeps the keyboard: the time goes where its caret is.
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => run(button.dataset['minutes'] ?? ''));
  }

  let shown = '';
  // Reading or editing: the buttons are only for editing.
  for (const button of document.querySelectorAll<HTMLButtonElement>('.dp-modes button[data-mode]')) {
    button.addEventListener('click', () => update(shown));
  }

  function update(source: string): void {
    shown = source;
    let raw: Readonly<Record<string, unknown>> = {};
    try { raw = parseDocument(source).frontmatter.raw; } catch { /* not minutes */ }
    on = isMinutes(raw);
    if (!group) return;
    group.hidden = !on;
    group.toggleAttribute('data-reading', options.reading());
  }

  return {
    get on() { return on; },
    /** The document as it is now: whether it is minutes, and so whether the bar shows. */
    update,
  };
}
