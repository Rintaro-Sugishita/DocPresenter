// A document shown a sheet at a time, with a tab for each sheet — as the
// presenter in VS Code shows it — or all of it in one column.
//
// The HTML the build writes holds each sheet (`#`) as a section of its own,
// `section.dp-sheet` with its title in `data-title`, and the cover, when there
// is one, before them in `section.dp-front`. The tabs only hide and show those
// sections: nothing is set again, so switching is instant and what is printed
// or put in a PDF is the whole document either way.

/** How a document is shown: a sheet at a time, or every sheet one after another. */
export type SheetMode = 'tabs' | 'scroll';

/** The sheets of a rendered document, with their titles. */
export function sheetsOf(main: HTMLElement): { readonly section: HTMLElement; readonly title: string }[] {
  return [...main.querySelectorAll<HTMLElement>(':scope > section.dp-sheet, :scope > * > section.dp-sheet')]
    .filter(section => !section.parentElement?.closest('section.dp-sheet'))
    .map((section, i) => ({ section, title: section.dataset['title'] || `${i + 1}` }));
}

export interface SheetTabsOptions {
  readonly mode: SheetMode;
  /** The tab chosen when the tabs are drawn, from 1. Past the end is the last. */
  readonly selected: number;
  /** Called when the reader picks another sheet. */
  onSelect?(index: number): void;
  /** The tab bar's name, for a screen reader. */
  readonly label: string;
}

/**
 * Puts tabs below the document (at the window's foot, as in VS Code) when it has more than one sheet and the mode
 * is `tabs`, and shows only the chosen sheet (the cover goes with the first).
 * Returns how to choose a sheet from outside, or undefined when no tabs were
 * drawn. Left and Right on a tab move to the one beside it.
 */
export function attachSheetTabs(
  main: HTMLElement, options: SheetTabsOptions,
): { select(index: number): void; readonly bar: HTMLElement } | undefined {
  const sheets = sheetsOf(main);
  main.querySelector(':scope > .dpw-tabs')?.remove();
  for (const { section } of sheets) section.hidden = false;
  const front = main.querySelector<HTMLElement>(':scope > section.dp-front');
  if (front) front.hidden = false;
  main.classList.toggle('dpw-tabbed', false);
  if (options.mode !== 'tabs' || sheets.length < 2) return undefined;

  const doc = main.ownerDocument;
  const bar = doc.createElement('div');
  bar.className = 'dpw-tabs';
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', options.label);
  const tabs = sheets.map(({ title }, i) => {
    const tab = doc.createElement('button');
    tab.type = 'button';
    tab.className = 'dpw-tab';
    tab.setAttribute('role', 'tab');
    tab.dataset['index'] = String(i + 1);
    tab.textContent = title;
    tab.title = title;
    tab.addEventListener('click', () => { select(i + 1); options.onSelect?.(i + 1); });
    tab.addEventListener('keydown', event => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (step === 0) return;
      event.preventDefault();
      const next = Math.min(sheets.length, Math.max(1, i + 1 + step));
      select(next);
      options.onSelect?.(next);
      tabs[next - 1]?.focus();
    });
    return tab;
  });
  bar.append(...tabs);
  main.append(bar);
  main.classList.add('dpw-tabbed');

  const select = (index: number): void => {
    const chosen = Math.min(sheets.length, Math.max(1, index));
    sheets.forEach(({ section }, i) => { section.hidden = i + 1 !== chosen; });
    if (front) front.hidden = chosen !== 1;
    tabs.forEach((tab, i) => {
      const on = i + 1 === chosen;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    });
    tabs[chosen - 1]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  select(options.selected);
  return { select, bar };
}

/** The sheet a part of the page is on, from 1; undefined outside every sheet. */
export function sheetOfNode(main: HTMLElement, node: Node): number | undefined {
  const element = node instanceof Element ? node : node.parentElement;
  const section = element?.closest('section.dp-sheet');
  if (!section) return undefined;
  const index = sheetsOf(main).findIndex(sheet => sheet.section === section);
  return index < 0 ? undefined : index + 1;
}
