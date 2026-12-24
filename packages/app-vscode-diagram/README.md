# DocPresenter Diagram (VS Code extension)

[日本語](https://github.com/Rintaro-Sugishita/DocPresenter/blob/HEAD/packages/app-vscode-diagram/README.ja.md)

Draw diagrams **as text or on a canvas** — flowcharts laid out from their arrows, and free-form drawings placed the
way you would in PowerPoint: system diagrams, screen sketches, annotated screenshots. A drawing is a `.dgm` text file,
so every change is a readable Git diff, and the canvas writes back only the lines it changes.

![A screen design on the canvas, a button being dragged along a guide](https://raw.githubusercontent.com/Rintaro-Sugishita/DocPresenter/HEAD/packages/app-vscode/images/en/2-canvas.png)

It comes with [DocPresenter](https://github.com/Rintaro-Sugishita/DocPresenter/blob/HEAD/packages/app-vscode/README.md),
the design-document extension, which takes drawings into documents and exports them to HTML, PDF and PowerPoint. It
also works on its own.

## Kinds of drawing

**flow**: write the shapes and how they connect; the layout is worked out for you.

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

<img src="https://raw.githubusercontent.com/Rintaro-Sugishita/DocPresenter/HEAD/packages/app-vscode/images/en/dgm-flow.png" alt="The flowchart laid out from the flow above" width="440">

**swim**: a swimlane diagram, written lane by lane, where **every line of a lane is a step**: the first line step 1,
the next step 2, a blank line a step the lane has nothing at. Steps run top to bottom and lanes left to right, so you
read both what each lane does in order and what happens together. Two shapes share a step in a
`group prep "Packing" { … }`. The arrows are written outside the lanes, as in a flow, and move nothing: they may point
down, across or back up. Inserting a step adds a blank line to each lane and moving a shape swaps lines, so no other
line changes — work done by several people merges.

```
swim Ordering {
  lane cust "Customer" {
    order [Place order]


    recv ([Receive])
  }

  lane shop "Shop" {

    accept [Accept]
    ship [Ship]
  }

  order  --> accept
  accept --> ship
  ship   --> recv
}
```

**free**: shapes stay where you put them. The positions are in a `layout` section of their own, so moving a shape
changes one line there and nothing in what the drawing says.

<img src="https://raw.githubusercontent.com/Rintaro-Sugishita/DocPresenter/HEAD/packages/app-vscode/images/en/dgm-free.png" alt="A system diagram drawn where its layout puts the shapes" width="520">

## On the canvas

Right-click a `.dgm` → **"Open in DocPresenter Diagram"**, or press **Ctrl+K V** in the text to open the canvas beside it.

- Drag shapes to move them and the bottom-right handle to resize; they snap to guides lined up with other shapes,
  and to where the gaps between shapes come out equal.
- Double-click to change text. "+ Add" adds shapes such as rectangles and diamonds, icons such as routers and servers,
  and screen parts such as buttons and inputs. The shapes come first; on a drawing that uses screen parts (one with a
  `use` line), the parts come first and the shapes are under "Shapes".
- The flowchart symbols of JIS X 0121 (ISO 5807) are all there. The common ones — input/output, manual input, display, hexagon
  (preparation), loop start and end, subroutine, document — are in the shape list; several documents, manual operation,
  off-page connector, annotation, parallel mode, delay, collate, extract, merge and sort are under
  **"More flowchart symbols"**. In text they are written by name, as in `a@{ shape: loop-start, label: "…" }`.
- A gauge (`shape: gauge`) has a **"Gauge"** item on its right-click menu: how full (0–100%), the side it fills from
  (left, right, top, bottom) and the colour of the filled part. They are written into its style, as
  `level: 60%, level-from: bottom`.
- **Draw a line**: press "+ Line", then click the shape it starts from and the shape it goes to. Click the background or press Esc to cancel.
- In an automatic layout, a small slip while clicking does not move (and pin) a shape; only a clear drag does.
- Right-click a connection → **"Kind of line"** to make it solid or dashed, and to choose its arrows.
- **"Another colour…"** in the colour menus mixes any colour (HEX and RGB too). Recent colours and those the drawing uses are offered as well.
- The **"Fixed shapes"** button marks the shapes whose place or size is fixed, and the locked ones. It is shown in the editor only.
- Bring in a screenshot or any picture with **Ctrl+V** on the canvas, by dropping the file on it, or with **"Add a picture…"** under
  "+ Add". It keeps its proportions and can be resized. The file is kept in an `images` folder beside the drawing.
- Right-click → **"Copy the drawing as a picture"** puts the whole drawing on the clipboard as a PNG.
- Right-click to draw a line, group, delete, or hand a shape back to the automatic layout. Pick several shapes to line
  them up or spread them evenly; drag the middle of a line to bend it.
- Every gesture is written back as **one byte range** of the file, handed to VS Code as a `WorkspaceEdit`: undo, the
  unsaved dot and the Git diff are VS Code's own, and the text beside the canvas changes as you drag.
- Zoom with **Ctrl+wheel** (pinch) or the buttons at the top right (− / scale / + / fit to width). While zoomed,
  **Space+drag** (or a middle-button drag) moves the view.
- **"Source"** shows the text beside the canvas. While the text cannot be read (half typed), the canvas keeps the last
  picture and says what is wrong.
- A shape's words **break with Enter** (Ctrl+Enter commits, as DocPresenter's `commitKey` setting says); the file
  spells the break `\n`.
- **Add a note** from the right-click menu: words about a shape in a balloon beside it, written in its style
  (`api { note: "…" }`) — not a shape of its own. **"Notes"** at the top shows or hides them all; hidden, a note is
  still read by resting the pointer on its shape. Exports draw them unless `docpresenter.exportDiagramNotes` is off.
- **Put into a group** that is already there, or **take out of the group**, from the right-click menu: the group's
  line is rewritten and nothing moves.
- In a free drawing a shape can be **locked** (`lock` at the end of its `layout` line). Also: bring to front / send to
  back, resize several shapes at once, copy by holding Ctrl when you drop (pressed or released mid-drag), **Make lines
  level or plumb**, and lines that run square round shapes with **`route: avoid`** (whole drawing or one line).
- Name a project's own pictures in `.docpresenter/icons.yml` (`name: path`) and write `icon: name`; they are offered
  under "+ Part" too, where **"Name a picture as an icon…"** adds one from a picture in the repository and **"Name a folder's pictures as
  icons…"** adds a whole folder's, each named from its file (untick the ones you do not want). Writing
  `icons.yml` by hand, the repository's pictures are suggested; writing `icon:` in a `.dgm`, the names are. Give a name
  `light:` and `dark:` pictures under it and a dark screen draws the dark one (exports use the light one).
- In a swim, drag a shape to another step or lane to move it there (let go where it is to nudge it); where it will
  land is outlined while you drag, and no other line changes (onto a taken step, the two are put in a group with no
  frame; give it a label to show one). Drag a shape inside such a group and it alone leaves the group. Right-click a
  lane to **add a shape** at that step, **insert a step** above or below — in every lane, or **in this lane only** (or
  the lanes of the shapes picked) — remove an empty step (in every lane, or in this lane only; on a shape, close up
  the empty step above it), or **add a lane**. A drag that starts on a lane picks what it surrounds.
- A swim's steps are numbered down its left (in the editor only, never in the file or an export). Press a number to
  pick its step, drag along the numbers or Shift+click to pick several, and right-click to **insert as many steps**
  above or below, or **remove them** when they are empty. With lanes picked first (Shift+click for several), the same
  can be kept to those lanes. The lanes themselves cannot be
  dragged or resized.
- With the item table shown, drag the bar between it and the canvas to share the room. The bar over the drawing stays
  put as it scrolls.
- **Light / dark**: the **◐ Auto** button at the canvas's top right switches Auto (as VS Code's colour theme) → Light → Dark.
  With DocPresenter installed it is kept in its setting `docpresenter.colorScheme`, so drawings and documents match.
  It is the screen only: exported SVGs and the like are not affected.

## Writing a `.dgm` as text

Opened as text (the usual way, without "Open in DocPresenter Diagram"), a `.dgm` is coloured by layer and offers suggestions as you type:

- **At the top**: the sections (`flow` / `swim` / `free` / `overlay` / `layout` / `style` / `parts`) and `use "…"`. Inside the quotes
  of `use`: `default`, `icons`, and the workspace's files of parts, written relative to this drawing.
- **After a shape's id**: the twelve bracket pairs (`[ ]`, `([ ])`, `[( )]` …), the parts the drawing's libraries declare
  (`textbox:` …), and the connectors. **After a connector**: the shapes not yet joined from that one.
- **In `layout`**: the shapes with no pin yet, the connections with no corner yet, and the containers (`stack` / `grid` / `tabs`)
  with their settings and contents.
- **In `style`**: the shapes with no rule yet, the properties (`fill`, `line`, `icon` …) and their values (`dashed`, `net/router` …).

`#` comments the line (Ctrl+/), and errors at the top level are shown in red, as the format refuses them.

## Formatting

A drawing typed by hand can be put into its canonical form with **"DocPresenter Diagram: Format This Diagram"** (in the
Command Palette, or right-click a `.dgm` in the Explorer) or VS Code's own **"Format Document"** (Shift+Alt+F).

- **One drawing, one text.** The lines are put in an order taken from the drawing, not from the order they were
  typed: what a container holds after the container, everything else along the arrows, and the rest in reading
  order. Pins and style rules follow their shapes. So two people who draw the same thing get the same file.
- Spacing and spelling are made uniform: ids and numbers lined up in columns, `->` written `-->`, container settings
  written only where they differ from the default. A comment moves with the line below it.
- **The drawing never changes.** The result is read back and compared with the original — every box, every line's
  route, which of two overlapping shapes is in front. Where reading order would move a shape, the shapes keep the
  order they were written in, and a notification says so.
- The command saves the drawing (unless it had unsaved changes); "Format Document" leaves saving to you.
- The rules are in [spec/dgm.md §6.3](https://github.com/Rintaro-Sugishita/DocPresenter/blob/HEAD/spec/dgm.md).

## Exporting SVG

**"DocPresenter Diagram: Export This Diagram as SVG…"** (Command Palette, the editor's "…" menu, or right-click a
`.dgm`) saves the drawing as an SVG file, offering the drawing's own folder and name. The theme's drawing rules go
inside the file, and pictures a part points at by path are embedded, so it looks the same in a browser, an image
viewer or an office program.

## To and from Mermaid

**"DocPresenter Diagram: Write This Diagram as Mermaid (flowchart)"** writes a `flow` or `free` drawing as a Mermaid
`flowchart` and opens it, unsaved, beside the drawing. **"Convert Mermaid Flowchart to a Diagram (.dgm)"** does the
reverse; in Markdown, select a ```` ```mermaid ```` block first to convert just that. Neither changes the file it
reads. What the other notation has no word for — coordinates, pictures, click handlers — is left behind, and a message
says what.

## Unsaved drawings

Set a new file's language mode to `dgm` and it opens on the canvas before it is saved (as do "Open to the Side", SVG
export and formatting).

## The format

The `.dgm` format is specified in [spec/dgm.md](https://github.com/Rintaro-Sugishita/DocPresenter/blob/HEAD/spec/dgm.md)
and free for anyone to implement. Ids are letters, digits, `_` and kana/kanji — no hyphen, which connectors are made
of, so `a-->b` always reads as a connection from `a` to `b`.

## Display language

It follows VS Code's display language: Japanese when VS Code is in Japanese, English otherwise. This page is in
English whatever the display language; the Japanese version is linked at the top.

## Known issues

Defects we know about and have not fixed yet are listed in
[KNOWN-ISSUES.md](https://github.com/Rintaro-Sugishita/DocPresenter/blob/HEAD/KNOWN-ISSUES.md). Please read it before relying on the extension for important work.

## Licence

DocPresenter is Copyright © 2026 Rintaro Sugishita. It is free to use, including commercially, and to pass on unchanged;
changing it is not permitted. It comes as is, with no warranty and no liability. The terms are in
[LICENSE.md](https://github.com/Rintaro-Sugishita/DocPresenter/blob/HEAD/LICENSE.md).
