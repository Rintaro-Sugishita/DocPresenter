// The question asked when text that named files has been taken out.
//
// Deleting a line that said `@import "assets/shot.png"` or `![](img/a.png)`,
// or a whole sheet holding such lines, takes the name out of the document but
// leaves the file where it was. Usually that is what is wanted — the file may
// be used elsewhere, the line may come back — so the edit is made first and
// the question comes after: which of those files, if any, go as well. Every
// box starts ticked, but the button that deletes is never the one pressed by
// default; Escape, a click outside or "Keep" deletes nothing.

import { DEFAULT_LOCALE, type Locale } from '@docpresenter/base';
import { EDITOR_MESSAGES } from '../messages.js';

export interface FilesDropOptions {
  readonly owner: Document;
  readonly root: HTMLElement;
  /** The files, as the document wrote them. */
  readonly paths: readonly string[];
  /** Deletes the ticked files; returns why it could not (the form stays open saying so). */
  readonly onDelete: (paths: readonly string[]) => string | undefined;
  readonly onClose?: () => void;
  readonly locale?: Locale | undefined;
}

export interface FilesDropForm {
  close(): void;
}

export function openFilesDrop(options: FilesDropOptions): FilesDropForm {
  const { owner } = options;
  const t = EDITOR_MESSAGES.in(options.locale ?? DEFAULT_LOCALE);
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] => {
    const node = owner.createElement(tag);
    if (className) node.className = className;
    return node;
  };

  const backdrop = element('div', 'dp-names-backdrop');
  const form = element('form', 'dp-names dp-delete dp-drop');
  form.setAttribute('role', 'dialog');
  form.setAttribute('aria-modal', 'true');
  const heading = element('h2', 'dp-names-title');
  heading.textContent = t('editor.drop.title');
  heading.id = 'dp-drop-title';
  form.setAttribute('aria-labelledby', heading.id);
  const lead = element('p', 'dp-names-hint');
  lead.textContent = t('editor.drop.lead');
  form.append(heading, lead);

  const boxes = options.paths.map(path => {
    const row = element('label', 'dp-delete-choice');
    const box = element('input');
    box.type = 'checkbox';
    box.checked = true;
    box.value = path;
    const name = element('span', 'dp-delete-path');
    name.textContent = path;
    row.append(box, name);
    form.append(row);
    return box;
  });
  const hint = element('p', 'dp-names-hint');
  hint.textContent = t('editor.drop.hint');
  form.append(hint);

  const problem = element('p', 'dp-names-problem');
  problem.setAttribute('role', 'alert');
  problem.hidden = true;
  const buttons = element('div', 'dp-names-buttons');
  const keep = element('button', 'dp-names-cancel');
  keep.type = 'button';
  keep.textContent = t('editor.drop.keep');
  const ok = element('button', 'dp-names-ok dp-delete-danger');
  ok.type = 'submit';
  ok.textContent = t('editor.drop.ok');
  buttons.append(keep, ok);
  form.append(problem, buttons);
  backdrop.append(form);

  const sync = (): void => { ok.disabled = !boxes.some(box => box.checked); };
  for (const box of boxes) box.addEventListener('change', sync);
  sync();

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    owner.removeEventListener('keydown', onKey, true);
    options.onClose?.();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };

  form.addEventListener('submit', event => {
    event.preventDefault();
    const refused = options.onDelete(boxes.filter(box => box.checked).map(box => box.value));
    if (refused !== undefined) {
      problem.hidden = false;
      problem.textContent = refused;
      return;
    }
    close();
  });
  keep.addEventListener('click', close);
  backdrop.addEventListener('mousedown', event => {
    if (event.target === backdrop) { event.preventDefault(); close(); }
  });
  form.addEventListener('mousedown', event => event.stopPropagation());
  owner.addEventListener('keydown', onKey, true);

  options.root.append(backdrop);
  keep.focus();
  return { close };
}
