# DocPresenter

**English** | [日本語](README.ja.md)

Write software design documents in Markdown, with their diagrams and tables as plain-text files, and review them as
Git diffs. Move a shape or fix a table cell on screen, and only what you changed is written back to the file.

![A design document open in DocPresenter, shown as the printed pages](packages/app-vscode/images/en/1-pages.png)

**Try it in your browser:** [open the sample design document in the web viewer](https://rintaro-sugishita.github.io/DocPresenter/view.html?src=https://github.com/Rintaro-Sugishita/DocPresenter/blob/main/sample/docs/auth-design.md).
The viewer lives at <https://rintaro-sugishita.github.io/DocPresenter/>; `view.html?src=<URL of a file on GitHub>` opens any document.

## Overview

Design documents kept in Excel grid sheets, Word or draw.io cannot be diffed in any useful way: nobody can tell what
changed, and neither a reviewer nor an AI can read them well.

DocPresenter keeps a design document as a set of text files in your repository, and the tools here take it from
writing through checking and publishing to taking reviews back in. The source files are always the original: HTML,
PDF and PPTX are made from them on every build.

### What goes in the repository

```
docs/
  auth-design.md          the text (Markdown). `@import` brings in drawings and tables; `---` starts a new page
  auth-design/            drawings and tables used by this document only
    login-flow.dgm        a drawing. Write shapes and arrows and the layout is automatic; only shapes moved by hand are recorded
    screen-items.table    a table with merged cells
    login-sequence.mmd    a sequence diagram in Mermaid
shared/                   drawings, tables and glossaries shared by several documents
reviews/*.review.yml      a customer's review comments and the answers
```

Every file reads as it is, so a one-line fix is a one-line diff. See [`sample/`](sample/README.md) for a real layout.

### What it does

| | |
|---|---|
| **Editing** | Edit the text, drawings and tables as they look, in VS Code or in the web page. Move a shape or fix a cell and only that is written back; no other line changes. Undo and the unsaved marker are VS Code's own |
| **Drawings and tables** | Write a drawing as text or draw it with the mouse on a canvas. Tables too: as text, or in a spreadsheet-like grid ([below](#drawings-and-tables-in-code-or-on-screen)) |
| **Numbering and references** | Figures, tables and chapters are numbered, and references such as `@fig-…` become "Figure 3". The table of contents and the cover are made for you. Numbers are never written in the source, so adding a figure leaves unrelated lines alone |
| **Output** | Each document is exported to **HTML / PDF / PPTX** in `out/build`. PDFs embed their fonts, long tables break across pages, and tables you mark go on landscape pages. In PPTX, drawings and tables become shapes and tables you can edit in PowerPoint |
| **Checking** | Broken references, files no output includes, and mistakes in drawings and tables are listed as `path:line:column` without exporting anything. Errors end with exit code 1, so it works as a CI check |
| **Showing changes** | Compare with a commit, tag, branch or another folder and the changed places are marked in the output, with no colouring by hand. In VS Code use the **"With Changes…"** button above the document; on the command line, `--diff-from` |
| **Back from PowerPoint** | Shapes moved or text corrected in an exported PPTX can be taken back into the `.dgm`, just those changes |
| **Taking reviews in** | A customer who does not use Git only writes notes on the PDF. The notes go into `reviews/*.review.yml`, and a PDF carrying your answers goes back. Each comment is recorded by its place in the source and the words it quotes, so it is followed as the document moves on |

A build never writes to the sources. They change only when you edit on screen, take changes back from PowerPoint,
or take a review in.

### What it does not do

- Import existing Excel or Word design documents. It is meant for teams starting to write design documents in
  Markdown. Table values can still be copied to and from Excel through the clipboard
  ([below](#tables-a-text-format-and-a-spreadsheet-like-grid)).
- Export to Word or Excel. PDF and PPTX are enough to hand documents out.
- Draw ER diagrams. Draw them in a tool made for it, such as [ErCreator](https://github.com/Rintaro-Sugishita/ErCreator-releases),
  and import the file.

## Drawings and tables, in code or on screen

Drawings (`.dgm`) and tables (`.table`) **can be written as text or edited with the mouse on screen**. Either way they
are saved to the same single text file, and an edit on screen rewrites only the lines it changed. People who prefer
text and people who prefer the screen can work on the same files together.

### Drawings: flowcharts, and free-form drawings as in PowerPoint

A `.dgm` is drawn in one of two ways.

**flow**: write the shapes and how they connect, and the layout is worked out for you. For processes, procedures and
state transitions.

```
flow {
  start   ([Order received])
  check   {In stock?}
  reserve [Reserve stock]
  backord [Back-order]
  ship    ([Ship])

  start   --> check
  check   --> reserve "yes"
  check   --> backord "no"
  reserve --> ship
  backord --> ship
}
```

<img src="packages/app-vscode/images/en/dgm-flow.png" alt="The flowchart laid out automatically from the flow above" width="440">

**free**: shapes stay where they are put. For architecture drawings and screen sketches, as you would draw them in
PowerPoint.

```
free {
  shop  [Order page]
  api   [Order API]
  stock [Stock service]
  db    [(Order DB)]

  group back "Internal" { api; stock; db }

  shop  -> api   "HTTPS"
  api   -> stock
  api   -> db
}

layout {
  shop  @ ( 40, 100) 140x60
  api   @ (260, 100) 140x60
  stock @ (480,  40) 140x60
  db    @ (480, 160) 140x60
  back  @ (240,  20) 400x220  z:-1
}
```

<img src="packages/app-vscode/images/en/dgm-free.png" alt="The architecture drawing drawn where the free layout above puts it" width="520">

**Drawing on screen** ("Open in DocPresenter")

![Dragging a button on the canvas; it snaps to a guide](packages/app-vscode/images/en/2-canvas.png)

- Drag shapes to move them and the bottom-right handle to resize; they snap to guides lined up with other shapes'
  edges and centres.
- Double-click to change text. "+ Add" adds shapes such as rectangles and diamonds, icons such as routers and servers,
  and screen parts such as buttons and inputs.
- The right-click menu draws lines, groups, deletes, hands a shape back to the automatic layout, and more.
- Pick several shapes to line up their edges or centres, or to spread them evenly.
- **Draw a line**: press "+ Line", then click the shape it starts from and the shape it goes to. Click the background or press Esc to cancel.
- In an automatic layout, a small slip while clicking does not move (and pin) a shape; only a clear drag does.
- Drag the middle of a line to bend it and its end to connect it elsewhere. Arrowheads and line weight can be chosen.
- In a flow drawing only the shapes you moved by hand are recorded; the rest stay laid out automatically.

**Screen design: labelled inputs and the item list**

![A login screen with the labels on the left; the inputs' left edges line up](packages/app-vscode/images/en/4-fields.png)

- An input added with "+ Add" comes with its label, ready to type. It moves and is deleted together with its label.
- "Put the labels on the left / on top" on the right-click menu switches where the whole form's labels go. On the left, the
  inputs' left edges line up, and the label column's width is set by dragging.
- Renaming a label renames the item in the item list (`.table`) in the same single edit. The text inside an input is
  a sample value and never becomes an item name.

**Writing it as code** (opened as text)

- Opened as text in VS Code, a `.dgm` is coloured by what each part is, and offers shapes, parts, connection targets,
  properties and the like as you type.
- Mistakes are underlined in red and listed in the Problems panel.
- One shape is one line, so a diff says plainly what changed.
- The format's [specification](https://github.com/Rintaro-Sugishita/DocPresenter/blob/HEAD/spec/dgm.md) is public, so
  AI agents such as Claude Code can write it too.
- Shapes moved in an exported PowerPoint can be taken back into the `.dgm`.

### Tables: a text format and a spreadsheet-like grid

Tables that outgrow Markdown (merged cells, column widths, colour) are written as `.table`.

```
| Stage    | State     | Meaning              | Next step     |
|:--------:|-----------|----------------------|---------------|
| Open     | Received  | The order came in    | Reserve stock |
| ^        | Confirmed | Stock is reserved    | Ship it       |
| Closed   | Shipped   | It has left          | —             |
| ^        | Cancelled | It was called off    | —             |

style {
  col:Stage { width: 16% }
  col:State { width: 18% }
}
```

<img src="packages/app-vscode/images/en/table.png" alt="The table drawn from the .table above, with the stages merged" width="560">

**The text format**

- It reads like a Markdown table; `^` merges a cell with the one above.
- Column widths, fills and text colours go in a `style` section below the table, apart from its body, so the table
  stays readable as a table.
- Cells can hold lists, and ranges can be named.
- Fixing one cell is a one-line diff. The [specification](https://github.com/Rintaro-Sugishita/DocPresenter/blob/HEAD/spec/table.md) is public.

**Editing on screen**

![A .table opened as a grid, with a cell's fill and text colour being chosen](packages/app-vscode/images/en/3-table.png)

- It works like a spreadsheet: click to pick a cell, move with the arrow keys, type to overwrite, and Enter or Tab to
  confirm and move on.
- Shift+arrows or a drag picks a range. Copy and paste to and from Excel and other spreadsheets.
- The right-click menu adds and deletes rows and columns, and merges and splits cells.
- Drag a column's edge to set its width. Fill, text colour and alignment can be set on cells, rows, columns and the
  header.
- "Tidy source" lines up the text's columns; "Source" edits the `.table` directly.
- In an item list, the "Type", "Required" and "Align" cells offer choices (Alt+↓ opens them). Types are the words the
  table already uses and the types the screen's parts suggest. Required and Align toggle with the space bar.

![The choices open on an item list's type cell](packages/app-vscode/images/en/5-choices.png)

**Exchanging with Excel, through the clipboard**

Excel files (.xlsx) are neither read nor written. Instead, cells are copied and pasted to and from spreadsheets as they are.

- **Excel → table**: copy a range in Excel or Google Sheets, pick a cell in the table and paste. The values go in with
  the picked cell at the top left, and rows and columns are added if needed. The whole paste is one edit, undone in
  one step.
- **Table → Excel**: copy (or cut) a range in the table and it goes on the clipboard as tab-separated text, ready to
  paste into a spreadsheet. The header row can be part of the range. Places covered by a merge become empty cells (the
  value is not repeated).
- Cells with line breaks (Alt+Enter) or quotes travel as one cell. A table cell is one line, so a pasted line break
  becomes a space. `|` is written as the character `\|`.
- Formatting such as colours and borders does not travel: only the values.

## Packages

[Why they are split, and where the borders are: packaging.md](design/packaging.md). Dependencies flow one way.

| Package | What is in it | Published on its own |
|---|---|:--:|
| `packages/base` | Byte ranges, edits, inline notation, shared UI parts, the display-language machinery (Japanese and English) | foundation |
| `packages/diagram` | Drawing: the notation, layout, SVG rendering, parts libraries, the canvas GUI | **yes** |
| `packages/markdown` | The document engine: Markdown, tables, numbering, HTML rendering (no screen of its own) | **yes** |
| `packages/pdf` | PDF: page planning, reading the typeset DOM, page breaks, writing | part of the product |
| `packages/pptx` | PPTX: the deck, DrawingML, the archive | part of the product |
| `packages/build` | The build: finding roots, the closure of references, diagnostics, writing the outputs | part of the product |
| `packages/editor` | The design-document editing UI: sheets, text blocks, the table grid | part of the product |
| `packages/app-vscode` | The VS Code extension "DocPresenter": the document editor, export and review commands. Installs the drawing extension with it as an extension pack | part of the product |
| `packages/app-vscode-diagram` | The VS Code extension "DocPresenter Diagram": `.dgm` colouring, completion, formatting, the canvas and SVG export (made from base + diagram only) | **yes** |
| `packages/app-web` | The web viewer: opens a repository URL or a folder on this computer and reads it typeset, and makes PDFs (no server) | part of the product |
| `packages/dgm` | The `dgm` command: export (svg / png), check, format and new for `.dgm` (made from base + diagram only) | **yes** (`@docpresenter/dgm`) |
| `packages/cli` | The `docpresenter` command: export, check, format, import, init and new for documents and drawings | **yes** (`docpresenter`) |

## Running it

Node 22 or later. **Only to write PDFs**, a Chromium-based browser on this machine (Chrome, Edge or Chromium) and a
Japanese font are used: the browser does the typesetting and the font is embedded in the PDF. Both are looked for in
their usual places; when one is not found, the build **says where it looked and writes HTML and PPTX only** (it never
drops the PDF silently). If they are elsewhere, name them:

```
npx --no-install docpresenter export --root sample --chromium "C:\Program Files\Google\Chrome\Application\chrome.exe"
npx --no-install docpresenter export --root sample --font "C:\Windows\Fonts\YuGothR.ttc"
# or the environment variables DOCPRESENTER_CHROMIUM / DOCPRESENTER_FONT
```

```
npm install
npm test                        # unit tests
npx tsc --build                 # type check and build
npm run build:cli               # bundle the docpresenter and dgm commands (needed for docpresenter below)

node tools/build-editor-demo.mjs   # the document editor        → out/editor.html (with a PDF button)
node tools/build-canvas-demo.mjs   # the drawing tool on its own → out/canvas-app.html
npx --no-install docpresenter export --root sample   # export the sample → sample/out/build/docs/*.{html,pdf,pptx}
                                  #   long tables cross pages; tables marked {page="landscape"} get landscape pages
npx --no-install docpresenter export --root sample --diff-from HEAD~3   # mark the changes since an earlier version
npx --no-install docpresenter check --root sample    # check everything without exporting (exit code 1 on errors; --strict on warnings too)
npx --no-install docpresenter format --root sample   # list drawings that need formatting (--write rewrites, --check exits 1)
npx --no-install docpresenter import sample/out/build/docs/auth-overview.pptx --root sample   # read corrected drawings back (--write writes them)
npx --no-install docpresenter import <pdf> --root sample   # take a PDF's notes in as review comments (--write writes them)

node tools/build-vscode.mjs        # the VS Code extensions (both) → packages/app-vscode/media/ and packages/app-vscode-diagram/media/
node tools/build-web-viewer.mjs    # the web viewer                → out/web/ (can be put on GitHub Pages)

node tools/check-spec.mjs          # do the specification and the implementation agree
for f in tools/check-*.mjs; do node "$f"; done   # every check (run the three above first)
```

### The command line (`docpresenter` and `dgm`)

There is `docpresenter` for documents and `dgm` for drawings alone ([build model §6](design/build-model.md)).
`npm run build:cli` bundles them into `packages/cli/media/` and `packages/dgm/media/`; after `npm install` they can be
run inside the repository with `npx --no-install` (without `--no-install`, npm fetches a different package of the same name).

```
npm run build:cli
npx --no-install docpresenter export --root sample                  # as output: says → sample/out/build/docs/…
npx --no-install docpresenter export sample/docs --root sample --to pdf,png --out out/x --flat
npx --no-install docpresenter check --root sample --strict
npx --no-install docpresenter import sample/out/build/docs/order-slides.pptx --root sample   # --write writes it
npx --no-install dgm export sample/shared --root sample --to svg,png --background transparent
npx --no-install dgm format --root sample --check
npx --no-install dgm items --root sample --check                    # do the screens' item lists match the screens
npx --no-install dgm new ../my-docs/docs/order/design/order-screen --kind screen   # a screen and its item list together
npx --no-install docpresenter init --root ../my-docs --title "Order management design"   # set up a workspace (overwrites nothing)
npx --no-install docpresenter new doc ../my-docs/docs/order/design --title "Orders" --series SD-ORD-
npx --no-install dgm new ../my-docs/docs/order/design/flow --kind flow
```

## Display language

The UI speaks Japanese and English. [How it is chosen: decisions §9.4](design/decisions.md).

- **VS Code** follows VS Code's display language (English for anything but Japanese).
- **The web pages** (`out/editor.html`, `out/canvas-app.html`) ask once, the first time, and remember it on this
  device. Change it under "表示言語 / Language" in the settings panel; `?lang=en` opens in English that once.
- **The command line**: `docpresenter export --lang en` (`dgm` too). Without it, the machine's language settings decide.

**Words that go into the outputs** — the cover's headings, the table of contents, "図 1 / Figure 1" — are in the
language of whoever builds. To keep the outputs' language fixed in CI, pass `--lang`.

To add wording, write the Japanese and the English side by side in the package's `src/messages.ts`. A missing English
string fails the tests (`checkMessages`). The wording in a VS Code extension's `package.json` goes into
`package.nls.json` (English) and `package.nls.ja.json` (Japanese), and the editor (WebView) gets the same language in
the `locale` of its `open` message. An extension's README is shown in English whatever the display language, so the
Japanese one is linked at its top. This README is the same: `README.md` is English and `README.ja.md` Japanese.

## Using it in VS Code

There are two extensions: **DocPresenter** for design documents and **DocPresenter Diagram** for drawing.
Installing DocPresenter installs DocPresenter Diagram with it, as an extension pack.

```
npx tsc --build                  # type check (both extensions included)
node tools/build-vscode.mjs      # both: packages/app-vscode/media/ (extension.cjs + webview.js + exporter.js + theme.css
                                 # + mermaid-page.js + harfbuzz-subset.wasm) and packages/app-vscode-diagram/media/ (extension.cjs + canvas.js + theme.css)

tools\package-vscode.bat            # build, then make docpresenter-<version>.vsix and docpresenter-diagram-<version>.vsix in out\vsix\
tools\package-vscode.bat install    # the same, then install both into this computer's VS Code
tools\reinstall-vscode.bat          # build and make them, then uninstall both and install them again (the version may stay the same). Then "Reload Window" in VS Code
code --install-extension out\vsix\docpresenter-diagram-0.1.9.vsix   # on another computer, the drawing extension first,
code --install-extension out\vsix\docpresenter-0.1.9.vsix           # then this one (the pack names the drawing extension)
```

DocPresenter Diagram's canvas is made from the drawing packages alone (`@docpresenter/base` and
`@docpresenter/diagram`) and carries nothing of the document side.

In a new repository, "DocPresenter: Set Up This Folder" sets up the recommended folders, a first document, and a
specification of how to write for agents (`.docpresenter/guide.md`). Open a `.md` and run "DocPresenter: Open in DocPresenter". Edits are handed over as `WorkspaceEdit`s of **one byte range per gesture**, so **undo, the unsaved dot and
the Git diff are VS Code's own**. While developing, open the repository in VS Code and press **F5** (`npm run
build:vscode` runs first, then a development window opens with both extensions loaded and `sample/` open).
The **Export (HTML / PDF / PPTX)** buttons above an open document write it to `out/build`. There are also commands to
export every document with `output:` (as each says, or in the formats you pick). Right-click a `.md` in the Explorer for
"Open in DocPresenter", or a `.dgm` for "Open in DocPresenter Diagram". A `.dgm` written as text gets colouring and
completion, and can be formatted and exported to SVG
([`packages/app-vscode-diagram/README.md`](packages/app-vscode-diagram/README.md)). Code blocks are coloured by their
language and ` ```mermaid ` becomes a diagram (see [`sample/docs/code-and-mermaid.md`](sample/docs/code-and-mermaid.md)).
More in [`packages/app-vscode/README.md`](packages/app-vscode/README.md).

`out/canvas-app.html` is made from base + diagram alone: not one byte of the document engine is in it
(`out/canvas/index.html` is the same folded into one file).

## Specifications

The `.dgm` and `.table` specifications are **in English in [`spec/`](spec/README.md)**. These two formats are
[not covered by the licence](LICENSE.md#7-file-formats-and-notations-are-not-covered): **anyone may implement them, in
any language**.

| | |
|---|---|
| [`spec/dgm.md`](spec/dgm.md) | Drawings: shapes, connections, positions placed by hand, style |
| [`spec/table.md`](spec/table.md) | Tables: merged cells, blocks, named ranges, style |
| [`spec/inline-text.md`](spec/inline-text.md) | The formatting allowed inside labels and cells |

## Licence

**The source is available, but this is not open source.**
Use it freely, commercially too, and redistribute it unchanged. Modification is not licensed (building, bundling and
minifying are not modification). It is free of charge and comes with no warranty; the author is not liable for
damages. The text is [`LICENSE.md`](LICENSE.md) (the English text is authoritative).

| | |
|---|---|
| [`LICENSE.md`](LICENSE.md) | The licence (in force from 2026-11-04, and applying to versions published before then) |
| [`legal/CLA.draft.md`](legal/CLA.draft.md) | A draft of the contribution licence. Contributors keep their copyright |
| [design/licensing.md](design/licensing.md) | The policy and why |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to report and send PRs |
| [KNOWN-ISSUES.md](KNOWN-ISSUES.md) | Known defects |

## Design

Decisions are gathered in [design/decisions.md](design/decisions.md). What is not built yet is in
[design/backlog.md](design/backlog.md), and what is not decided yet in [design/open-issues.md](design/open-issues.md).
