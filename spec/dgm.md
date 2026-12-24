# The `.dgm` drawing format

Version 0.1 (draft) · part of the [DocPresenter format specifications](README.md)

A `.dgm` file is a drawing that a person can read, a machine can render, and a
code review can follow line by line. It exists because the two established
answers each give up something: a hand-placed drawing (PowerPoint, draw.io)
keeps no meaning and produces a diff nobody can read, and a computed drawing
(Mermaid) keeps the meaning but gives the author no way to fix a layout that
came out wrong.

The format's one idea is that **you do not have to choose**:

> The layout is computed by default. Only the positions a person moved by hand
> are recorded, and those always win.

Thirty shapes, three of which someone cared about, is three lines of
coordinates — and the next shape added does not move them.

The [common rules](README.md) — UTF-8, LF or CRLF, trimmed lines, `#` comments, byte
offsets — apply throughout and are not repeated here.

---

## 1. Shape of the file

A file is a sequence of **sections**, with blank lines and comments allowed
between them. A section opens with a line naming it and ending in `{`, and
closes with a line holding the matching `}`.

```
free Authentication {
  …
}

layout {
  …
}

style {
  …
}
```

There are six section names, in three layers:

| Layer | Section | Holds | Required |
|---|---|---|:--:|
| **L1 semantics** | `free` / `flow` / `swim` / `overlay` | what is in the drawing | **exactly one** |
| **L2 layout** | `layout` | positions a person pinned, corners a line turns through | optional |
| **L3 style** | `style` | the theme, and per-shape appearance | optional |

A file **MUST** contain exactly one of `free`, `flow`, `swim`, and `overlay`; a reader
MUST report an error when there is none. It **SHOULD** contain at most one
`layout` and one `style`; a reader that finds several MUST merge them in the
order they appear.

Sections MAY appear in any order. A writer SHOULD write them in the order above,
which puts the part a reviewer reads first at the top of the diff.

**Any other line at the top level is an error.** A reader MUST NOT skip it.

### 1.1 The section header

The opening line is the section name, then optional free text, then `{`:

```
free Authentication {
```

The free text is a **title for people**. A reader MAY show it and MUST NOT
attach meaning to it, with two exceptions: `overlay` requires it, and there it is
a quoted path (§5); and in `flow` and `swim`, a first or last word that is one of
Mermaid's directions says which way the flow runs (§3.5). The text MUST NOT contain `{`.

### 1.2 Why three layers

So that a diff says which kind of change it is without being read closely.

- Semantics changed → only the `free` / `flow` / `swim` block moved. **Review this.**
- Someone nudged a shape → only `layout` moved. **Skip this.**
- Colours changed → only `style` moved.

"Reviewable" does not mean "small". It means **it is obvious which part of the
diff deserves attention**. Layer separation is how this format gets there;
draw.io's XML fails not because it is verbose but because all three are
interleaved in it.

## 2. Identifiers

An identifier — a shape's id, a group's id, an endpoint of a connection, a style
selector — matches:

```
[A-Za-z0-9_぀-鿿]+
```

That is ASCII letters and digits, `_`, and the range U+3040–U+9FFF, which
covers hiragana, katakana, and CJK ideographs. Full-width alphanumerics and
half-width katakana are **not** identifier characters.

**A hyphen is not an identifier character**, as it is not in a variable's name.
Connectors are made of hyphens (§3.2), and an identifier that could hold one
makes a line read two ways: `a-->b` would be a connection from `a-`. Without it,
`a-->b` is a connection from `a` to `b`, spaces or not. A reader MUST report an
error naming an identifier written with a hyphen — where a shape, a group, a
connection's end, a group's member, a pin, a bend, a container or its cells, or
a style rule names one — rather than read the line some other way. Write
`db_primary` or `dbPrimary`.

The name of a part (§7.4, `id textbox:"…"`) is not an identifier in this sense:
it follows an identifier and a space, never a connector, and MAY contain `-`
(`net-router`).

Identifiers **MUST** be unique within a file across shapes and groups. A reader
MAY report a duplicate; where it does not, the later definition wins.

Identifiers **MUST** be stable and readable: `db_primary`, not a GUID. This is a
requirement on **writers**, including interactive editors: a generated
identifier that changes between saves destroys the diff, which is the only
reason this format exists. A writer that must invent a name SHOULD derive it
from the kind of shape and the smallest free number (`branch1`, `branch2`).

## 3. The semantics layer: `free` and `flow`

Both sections hold the same three kinds of line. They differ only in what a
renderer does with a shape that has no pin (§4.4):

- **`free`** — the author places everything. A shape with no pin has no position.
- **`flow`** — positions are computed from the connections. A pin is an exception
  to that computation.

They are not two features. `free` is `flow` with the layout layer completely
filled in, and an author may move between them by pinning more or fewer shapes.

### 3.1 A shape

```
id <bracketed label> [:::class]
```

The brackets around the label decide the shape, as in Mermaid:

| Written | Shape | Notes |
|---|---|---|
| `id [text]` | rectangle | |
| `id (text)` | rounded rectangle | |
| `id ([text])` | stadium | start / end of a flow |
| `id [(text)]` | cylinder | a store. The label sits below the lid |
| `id ((text))` | ellipse | |
| `id {text}` | diamond | a decision |
| `id {{text}}` | hexagon | preparation |
| `id [/text/]` | parallelogram | input / output |
| `id [/text\]` | trapezoid, wide at the bottom | |
| `id [\text/]` | trapezoid, wide at the top | a manual operation |
| `id >text]` | note | an aside, not part of the flow |
| `id "text"` | text only, no outline | a caption sitting on something else |
| `id [[text]]` | rectangle with a bar inside each end | a subroutine: a step defined elsewhere |
| `id@{ shape: doc, label: "text" }` | sheet with a waved bottom | a document |
| `id@{ shape: gauge, label: "text" }` | rectangle filled part of the way | a gauge: how full, how far (§7.9) |

The rest of the flowchart set of JIS X 0121 (ISO 5807) has no bracket pair
and is written by name, as the document is:

| Name | Shape | Notes | Mermaid's name |
|---|---|---|---|
| `loop-start` | box with its top corners cut off | **start of a loop** | `notch-pent` |
| `loop-end` | box with its bottom corners cut off | **end of a loop** | — (`notch-pent`) |
| `docs` | three sheets stacked | several documents | `docs` |
| `manual-input` | box whose top edge rises to the right | input by hand | `sl-rect` |
| `display` | pointed at the left, rounded at the right | output on a screen | `curv-trap` |
| `off-page` | box coming to a point at the bottom | continued on another page | — |
| `comment` | bracket open to the right, no outline | an annotation | `brace` |
| `parallel` | two level lines, no outline | steps that start or end together | — |
| `delay` | square at the left, half round at the right | a wait | `delay` |
| `collate` | two triangles point to point | | `hourglass` |
| `extract` | triangle pointing up | | `tri` |
| `merge` | triangle pointing down | | `flip-tri` |
| `sort` | diamond cut across the middle | | — |

A reader MUST try the pairs in the order given, with `[[…]]` first: `[[…]]`
before `[/…\]` before `[/…/]` before `[…]`, and `{{…}}` before `{…}`.
Otherwise a trapezoid reads as a parallelogram and a hexagon as a diamond.

**A shape by name.** Mermaid 11 names the shapes it has no bracket pair for:
`id@{ shape: doc, label: "text" }`, the space before `@` optional. dgm reads
this form for the shapes that have no pair (the tables above), and for
Mermaid's names of all of them (`subproc`, `cyl`, `diam`, `hex`, `lean-r`,
`trap-b`, `trap-t`, `rounded`, `stadium`, `circle`, `text`, `notch-pent`,
`sl-rect`, `curv-trap`, `brace`, `hourglass`, `tri`, `flip-tri`, …), so a
flowchart copied from Mermaid reads as written. The label is optional and `\"`
is a quote inside it. A name dgm does not know is an error. A formatter writes
a shape that has a bracket pair with its pair, and the rest by the name in
the first column (`@{ shape: doc, label: "…" }`). A Mermaid export writes
Mermaid's name; where Mermaid has none it draws the nearest shape it has —
a rectangle for the gauge, the off-page connector and parallel mode, a
diamond for sort, and `notch-pent` for both ends of a loop.

Earlier versions of this table read `[/…\]` and `[\…/]` as the start and the
end of a loop. They read as trapezoids now, so a drawing keeps its look;
to draw JIS's loop limit, write `loop-start` and `loop-end`.

A label **MAY be empty** (`id []`). The label takes the inline notation in
[`inline-text.md`](inline-text.md) — `**bold**`, `` `code` ``,
`[text]{color=#c62828}` — because a label is prose that happens to sit in a box.

A shape's label is written on one line of the file, so `\n` in it **breaks the
line** there: `a [受付\n確認]` is drawn on two lines. This is the one escape a
label adds to the inline notation; `\\n` is a backslash followed by `n`. The
shape is as tall as its lines and as wide as the widest of them; a line that is
still too long wraps as any label does. A connection's label (§3.2) breaks at
`\n` the same way, and never wraps: its plate is as wide as its widest line and
one line taller for each break. A group's header is one line and does not break.

`:::class` names a style class the theme resolves (§7.3). It is optional and
comes last.

Three bracket pairs deserve a word on why they are here. The **two trapezoids**
are a pair by design: a flowchart's loop needs a start and an end that a reader
recognises as belonging together, and a single shape cannot say that. **Text
only** is a shape rather than a borderless rectangle because a screen mock-up is
mostly labels sitting on other things, and a rectangle with its outline turned
off is indistinguishable from one whose outline went missing.

### 3.2 A connection

```
from <connector> to ["label"]
```

| Connector | Line | Arrowhead |
|---|---|:--:|
| `-->` | solid | yes |
| `->` | solid | yes |
| `--` | solid | no |
| `-.->` | dashed | yes |
| `<-->` | solid | at both ends |
| `<->` | solid | at both ends |
| `<-.->` | dashed | at both ends |
| `~~~` | **not drawn** | no |

The rule a reader MUST apply is mechanical: the line is **dashed if the
connector contains `.`**, it has an **arrowhead if it ends with `>`**, and a
second one at its start **if it begins with `<`**. That leaves room for `-.-`
to mean a dashed line without an arrowhead when it is added, with no new rule
to learn.

`~~~` is Mermaid's invisible link: it is laid out like any connection — in a
`flow` it puts `b` after `a` — and is not drawn. A document and a slide leave it
out; an editor MAY show it faintly so that it can be picked. It MUST NOT have a
label, and a reader MUST report one: words on a line nobody sees are lost.

Either end MAY be a group (§3.3). In a `flow`, a connection to a group that has
no direction joins everything the group holds, so `g1 --> g2` lays all of `g2`
after all of `g1` and the two frames do not overlap; a group with a direction is
one shape there already (§3.5) and is joined as itself. A connection between a
group and something inside it does not change the order. The line runs from the
group's frame, as it runs from a shape's outline, and in a `flow` it meets the
frame level with its other end rather than at the frame's middle, where the
lines to what the group holds already run.

Both ends MAY be the same shape or group (`a --> a`). It is drawn as a loop
out of the side the flow does not use — the right of a top-to-bottom flow, the
bottom of a left-to-right one — and does not change the order.

When connections go round in a circle (`a --> b` and `b --> a`, or the same
between two groups), a `flow` cannot put every one forward. It follows the ones
a walk from the shapes nothing points at reaches first, then the rest as far as
they do not close the circle; the others are drawn going back. A connection to
a group is followed whole or not at all, so two groups that point at each other
stay apart.

To say which one decides, end the other with `~`:

```
a --> b
b --> a "戻る" ~
```

A connection ending in `~` is drawn as usual, label and all, but a `flow` is
**not ordered by it**: it runs whichever way the other connections put its
ends. `a ~~~ b ~` is an error — a link that only orders the flow, told not to.

`a <--> b` is one connection, keyed `a->b` like any other. It is not the same
as writing `a --> b` and `b --> a`: those are two connections, each with its own
label and its own bend.

The label, when present, MUST be in double quotes and MUST NOT contain a double
quote. It takes inline formatting.

A connection MUST NOT be written between the same ordered pair twice, because the
layout layer keys a bend by that pair (§4.3). A reader MAY report the duplicate.

An endpoint that names no shape is **not** an error: a reader MUST render what it
can and report a diagnostic naming the missing endpoint. Refusing the whole file
because one name is misspelt leaves the author with a blank canvas and no way to
find the typo.

### 3.3 A group

```
group id ["label"] [direction] {
  member
  member
}
```

The canonical form puts one member on a line under the group and the closing
`}` on a line of its own: adding or removing a member is then a line of its
own in a diff, and two branches that each add one merge without colliding on
one long line. The members MAY also be written on the group's own line,
separated by `;` (`group id "label" { a; b }`), which is what version 0.1
wrote; a reader MUST accept both, and both MAY mix `;` and line breaks. A
comment line among the members is allowed, though a formatter that has nowhere
to keep it leaves the file as written.

A group is drawn as a container behind its members and MAY be given a pin of its
own; DocPresenter writes `z:-1` for groups so that members stay clickable.
Nested groups are not specified in version 0.1, beyond what §3.5 says of a group
with a direction.

### 3.5 Direction

A `flow` runs top to bottom unless it says otherwise, in Mermaid's words:

| Word | The flow runs |
|---|---|
| `TB` | top to bottom (the default) |
| `TD` | top to bottom — Mermaid's other spelling of `TB` |
| `BT` | bottom to top |
| `LR` | left to right |
| `RL` | right to left |

The drawing's direction is a word of its header, first or last, so both
Mermaid's order and a titled header read:

```
flow LR {
flow Login LR {
```

A group takes a direction between its label and its members:

```
group back "Back end" LR { api; auth; log }
```

A group with a direction is laid out **on its own**, in its own direction, and
then takes part in the drawing around it as a single shape the size of its
frame. Its members' connections to shapes outside are drawn as usual. This holds
even when members connect outside — unlike Mermaid, which drops a subgraph's
direction in that case. A group with no direction is laid out the same way, in
the direction of whatever it sits in: its members are kept together, so no shape
that is not a member is ever placed inside its frame.

A directed group MAY list another group among its members: a directed one is
laid out inside it as one shape, and a plain one has its own members laid out in
the outer group's direction. A shape listed in two directed groups is laid out
in the first, and a reader SHOULD say so. A group that is also a container
(`stack` / `grid` / `tabs` in `layout`, [diagram model §3](../design/diagram-model.md)) is
arranged by the container, so its direction does not apply.

In `free`, nothing is computed, so a direction has nothing to act on; a reader
SHOULD say so rather than ignore it.

### 3.6 Swimlanes: `swim`

A `swim` is written lane by lane, and in a lane **every line is a step**:
the first line is step 1, the next step 2, and so on — a shape, a group of
shapes, or a blank line for a step the lane has nothing at. The steps are
time, top to bottom; the lanes are columns, left to right in the order
written. Where a shape goes is said by its lane and its line, not by the
connections: an arrow may point down, along a step, or back up, and
`a --> b` and `b --> a` may both be written.

```
swim 受注処理 {
  lane cust "顧客" {
    order [注文する]



    recv ([受取])
  }

  lane shop "店舗" {

    accept [受注]
    check {在庫?}
    ship [発送]
  }

  lane wh "倉庫" {



    group prep "出荷準備" {
      pick [ピック]
      pack [梱包]
    }
  }

  order  --> accept
  accept --> check
  check  --> pick  "あり"
  check  --> order "なし"
  pick   --> pack
  pack   --> ship
  ship   --> recv
}
```

**A lane** is `lane id ["label"] {` on a line of its own, its steps, and `}`
on a line of its own; the label defaults to the id. A lane is a group for every
other purpose: its id is unique among shapes and groups, a style rule may name
it, and a connection may end at it. A lane MUST NOT be written inside a lane.

**A step** is one line of the lane: a shape (any form of §3.1), a group of
shapes, or a blank line. A comment line is not a step, and blank lines after a
lane's last shape are no step of anything. A step MUST NOT be written as a
number (`3: …`); a reader MUST report one.

**A group at a step** — `group prep "出荷準備" {`, its shapes one a line
inside, `}` — puts its shapes side by side in a frame with its label, all at
the one step its first line is. A blank line inside it is not a step. It is a
group like any other: it may be styled, and a connection may end at it. Two
shapes share a step only in a group. A group at a step with no label
(`group g1 "" {`) only holds its shapes together: it draws no frame. An editor
writes the groups it makes that way, and a label given later draws the frame.

Connections are written outside the lanes, as in a flow. A shape written
outside every lane is drawn under the lanes, and a reader SHOULD say so.

**Why lines, not numbers.** A step inserted is a blank line added to each lane
it reaches; a shape moved leaves a blank line where it was and takes the place
of one where it goes. No other line changes, so two people who insert steps or
move shapes in different places make changes that merge. An editor MUST make
its changes this way.

**Placing.** A renderer gives each lane a column as wide as its widest step
and each step a row as tall as its tallest entry, top to bottom; an entry is
set in the middle of its cell. A lane is drawn as a frame round its column
with its label at the top; the rows MAY be ruled across the lanes, fainter
than the lanes' frames, since a step is there to arrange by. An editor SHOULD treat every lane as locked
(§4.1): its size and place are the steps'. An editor MAY insert a step in
some lanes only — a blank line in each — and MAY take a shape out of a group
at a step on its own, the group then holding one shape fewer, or — one shape
left — giving way to it. A pin (§4.1) wins as everywhere,
which is how a shape is nudged within its cell.

**Lines** run square, as a flow's do: down or up the page to a step in another
row, along the row to one in the same row — under the row, in the gap before
the next, when something stands between them.

### 3.4 Example

```
free {
  browser [User's browser]
  web     [Web front end]
  api     [Auth API]
  db      [(Member DB)]
  note1   >Reachable from the internal network only]

  group dmz   "DMZ"              { web }
  group intra "Internal network" { api; db }

  browser -> web  "HTTPS"
  web     -> api  "gRPC"
  api     -> db
  note1   -- api
}
```

## 4. The layout layer: `layout`

Everything in this section is geometry, and **only what a person decided** is
here. A reader MUST NOT expect a pin for every shape, and a writer MUST NOT add
one for a shape nobody moved.

### 4.1 A pin

```
id @ (x, y) [WxH] [z:N] [lock]
```

- `x`, `y` — the top-left corner, integers, possibly negative. Required.
- `WxH` — width and height, positive integers. Optional; a shape without them is
  sized to fit its label.
- `z:N` — stacking order, an integer, possibly negative. Optional, default `0`.
  Larger is in front.
- `lock` — an editor does not move or resize the shape: a frame behind the
  others, say, that a stray drag would otherwise pull out of place. It changes
  nothing drawn, and a reader that ignores it still reads the pin. An editor
  offers to lock and unlock it, and still lets the shape be picked, renamed
  and restyled.

```
layout {
  browser @ ( 40, 120) 140x60
  dmz     @ (220,  80) 180x140  z:-1
  home    @ (320, 640)
}
```

Coordinates are in **CSS pixels at 100% scale**, with x to the right and y down.
There is no unit suffix and no grid; a writer MAY round to a grid of its own
choosing and DocPresenter does, so that the shake of a hand on a mouse produces
no diff at all.

Shapes with the same `z` are drawn in the order they are **declared** in the
semantics layer, so the stacking of two overlapping shapes is decided by the file
and not by a map's iteration order.

A pin is **authoritative**. A renderer that computes positions MUST use the
pinned value unchanged — a computed layout that moved a shape someone placed by
hand would make pinning pointless.

### 4.2 One line per shape, keyed by id

The layout layer is a **map keyed by identifier**, not a list. A writer MUST
write at most one pin per identifier, MUST write each pin on its own line, and
SHOULD keep a stable order (DocPresenter keeps the order the lines already have,
and appends). Adding a shape MUST NOT move another shape's line. Putting the lines
in one order for the whole drawing is a formatter's job, done when asked (§6.3).

### 4.3 A bend

The corners a connection turns through:

```
from -> to @ (x, y); (x, y); …
```

```
layout {
  api -> db @ (600, 120); (600, 240)
}
```

- At least one point is required; a reader MUST report an error for a bend line
  with none.
- The points are the **intermediate** corners, in order from `from` to `to`. The
  two endpoints are not written: they are wherever the shapes are, which is the
  whole point of not storing them.
- The connection is identified by **its two endpoints only**. The connector
  written here is not compared; a writer SHOULD use `->` whatever the semantics
  layer says, and a reader MUST accept any run of `-` ending in `>`.
- A bend naming a connection that does not exist is a diagnostic, not an error.

Bends live in the layout layer, beside the pins, because a corner is geometry. The
semantics layer says what connects to what and says nothing about the path.

Where a connection has no bend, the renderer decides the path. **This is not a
gap in the format**: a path is computed where it is clear (§8), and a line that
would cross a shape detours around the drawing. An author who dislikes the
result adds corners, and an author who wants the corner gone deletes the line
— which must be possible **in one gesture**, because the alternative is what
happens when a Mermaid flowchart is imported into draw.io and every edge arrives
carrying a dozen waypoints that have to be removed one at a time.

**How an unbent line runs in a free drawing.** By default straight from shape
to shape. `route: avoid` alone on a line of the layout section makes every
unbent line of the drawing run as a flow's lines do: square, turning on a
curve, round the shapes in its way, along whichever way its two shapes are
further apart. One line can say otherwise for itself, `from -> to route:
straight` or `from -> to route: avoid`, on a line of its own where its bend
would go; a line with corners runs through them whatever it is told. A writer
leaves `route: straight` unsaid for the drawing, since it is the default, and
puts `route:` first in the layout section.

A size with no place is written without the `@`:

```
id WxH
```

It says how big a shape is and leaves where it goes to whatever arranges it.
That is for a shape a container holds: a pin takes a shape out of its container
(a pin wins), while `textarea1 320x90` makes a text box in a form taller and
keeps it in the form. A width narrower than the room its cell gives — in a
stack or a grid — is kept, the shape starting at the cell's left edge: one short
field among long ones. It is never wider than the cell. A member with no size
line fills its cell's width; the height is the shape's. A shape that also has a pin takes the pin's size, and a writer
that pins a shape with a size line moves the size onto the pin.

A container (`stack` / `grid` / `tabs`) pinned with a place and no size is as
big as what it holds: `stack1 @ (40, 60)`. The size is the one thing a container
can work out for itself, and writing it would only be a number to get wrong when
a member grows.

### 4.4 A shape with no pin

| Section | What a renderer MUST do |
|---|---|
| `flow` | compute a position from the connections |
| `free` | place the shape somewhere visible and report a diagnostic |

The second row is a requirement, not a suggestion. A `free` drawing has no
computation to fall back on, so a shape with no pin has no position — and a
renderer that answers by drawing nothing produces a drawing that **lies about
its own contents**. DocPresenter parks such shapes in a row below the drawing,
where they can be seen and dragged into place. It follows that an editor MUST
NOT offer to remove a pin in a `free` drawing: that would be the only statement
of where the shape is.

## 5. The semantics layer: `overlay`

An annotated image. The image is a binary a diff cannot show, so the numbering
and the wording are kept as text beside it.

```
overlay "../assets/login-screen.png" {
  ① @ (168, 126) -> (188, 132)  "Login ID"
  ② @ (168, 186) -> (188, 192)  "Password"
}
```

The header MUST be a quoted path, resolved relative to the `.dgm` file. Each
line is:

```
marker @ (x, y) -> (tx, ty) ["text"]
```

- `marker` — any run of non-space characters. Circled digits are conventional;
  nothing is enforced.
- `(x, y)` — where the marker sits. `(tx, ty)` — what it points at.
- Coordinates are in **the image's own pixels**, so they stay correct when the
  image is displayed at another size.
- The text is optional and takes inline formatting.

An `overlay` file MAY carry a `style` section. `layout` has no meaning in it.

## 6. Reading and writing

### 6.1 Reading

A reader MUST:

- report an error, naming the **1-based line number**, for: an unrecognised
  top-level line, an unclosed section, a shape whose brackets match no pair in
  §3.1, a pin or callout it cannot parse, a bend with no points, a missing
  semantics section, and an `overlay` without a quoted path;
- report a **diagnostic** rather than an error for: a connection endpoint that
  names nothing, a bend for a connection that does not exist, a group member
  that names nothing, and a style declaration it does not recognise;
- carry, for every shape, connection, pin, bend, and callout, **the byte range
  of its own line**.

That last requirement is what makes the format editable in place. An editor that
re-serialises the file to change one position will reformat lines nobody touched,
and the diff stops being reviewable — so every entity carries its own range, and
an edit replaces exactly that range.

### 6.2 Writing

A writer MUST:

1. **Write one entity per line.** A shape, a connection, a group, a pin, a bend,
   a callout — each is exactly one line.
2. **Never write a computed position.** Only what a person placed goes into
   `layout`. Writing the computed ones is the mistake this format exists to
   avoid: after it, adding one shape moves every coordinate in the file.
3. **Write integers** for coordinates and sizes.
4. **Keep identifiers stable** across saves (§2).
5. **Preserve what it does not understand.** Comments, unknown style
   declarations, and section titles survive a read-modify-write cycle.
6. **Change only what changed.** Each edit replaces one byte range. A writer that
   rewrites the whole file on every change satisfies this format's grammar and
   defeats its purpose.

### 6.3 Canonical form

A drawing typed by hand comes out in its author's order and spacing. A
**formatter** rewrites a file into its canonical form: **one text for one
drawing**, so that two people who draw the same thing get the same file,
whatever order they typed it in. It rewrites the whole file, which §6.2 forbids
an editor to do on its own; it is run when a person asks for it, and the diff it
makes is one reviewed as such. DocPresenter's is the VS Code command "Format This
Diagram" (also VS Code's "Format Document") and `tools/format-dgm.mjs`.

**The file.** The comments that open the file stay at the top. Then the `use`
lines, in their order; then the sections, in the order of §1 — the semantics
section, `layout`, `style` — and `parts` last. Several `layout`, `style` or
`parts` sections become one. An empty `layout` or `style` section is left out.
Sections are separated by one blank line and indented by two spaces. A comment
belongs to the line below it and moves with it; a blank line is written before a
line that has comments.

**The semantics section.** In a `swim`, the lanes first, in the order written
(§3.6), a blank line between them; then shapes, then groups, then connections,
each block separated by a blank line. In a lane every line keeps its place,
blank lines included, since each is a step; blank lines after the last entry
go, and a group's shapes come one level deeper than its first line.

| Line | Canonical form |
|---|---|
| header | `flow Title LR {` — the title, then the direction (§3.5); `swim` the same |
| lane | `lane id "label" {`, its steps one a line (a blank line an empty one), `}` |
| shape | `id [label]:::class`, the ids padded to one column. The brackets as tight as reading them back allows: `[ /a/ ]` keeps its spaces, or it would read as a parallelogram |
| part | `id part:"label"`; a part holding rows writes them two spaces deeper per level, `-` or `+`, then `*` for the picked one. A group of radio buttons (`ui/radios`) also keeps its caption: `id part:"label" {` |
| group | `group id "label" LR {`, then one member to a line two spaces deeper, then `}`. The label is left out when it is the id, which is what a group without one shows |
| connection | `from --> to "label"`, with a trailing `~` when it does not order the flow. One spelling per meaning: `-->` (also for `->`), `--`, `-.->`, `<-->` (also for `<->`), `<-.->`, `~~~` |

**The order.** Taken from the drawing, never from the order the lines were typed:

1. What a container (`stack` / `grid` / `tabs`) holds comes straight after the
   container, in the order the container arranges it. What a group holds comes
   together, in the group's place.
2. Everything else follows the arrows: a shape comes after the shapes whose
   arrows (`-->`, `-.->`) point at it. A line with no head or with two says
   nothing about which comes first.
3. Where the arrows leave a choice, the page decides: along the flow (§3.5), or
   in a `free` drawing top to bottom, then left to right, by where the shapes
   are drawn. Ties go by id.
4. Of two shapes that overlap at the same `z` and depth, the one behind is
   written first, since §4.1 paints them in the order they are declared.
5. Connections go by the place of the shape they leave, then of the one they
   reach.
6. Pins, containers and style rules go in the order of the shapes they name;
   bends, in the order of their connections. A line naming no shape comes last,
   by name.
7. Parts and callouts keep their order: under a library's headings it is the
   order its menu shows, and a callout's is the order its markers count.

**The layout section.** Containers, then pins, then bends. A pin is
`id @ (x, y) WxH  z:N`, the numbers right-aligned in their columns. A container's
settings are written only where they differ from the default, in the order
`right`, `cols`, `head`, `foot`, `gap`, `pad`, `scroll`, `show`; a column of
`cols` is written `name width` when it has a name, and `scroll` alone when it
runs the container's own way (down, for a grid); a grid is written a row to a
line with its cells lined up and separated by ` ; `; a stack or a set of tabs
holding two or more is written a name to a line (one name stays on the head's
line), so that a name added or moved is one line of a diff.

**The style section.** `theme`, then the rules, `id { fill: …, line: …, color: …,
align: …, icon: … }` — other properties after these, by name — then the lines
this grammar does not read, as they were.

Columns are measured in the columns a monospaced editor gives a character: two
for a wide (CJK) character, one otherwise.

**What a formatter guarantees.** It MUST NOT change what the file means or what
it draws. DocPresenter's reads its own result back and compares it with the
original — the model, every comment, and for `free`, `flow` and `swim` every box, every
route, and which of two overlapping shapes is in front — and writes nothing it
cannot prove the same. Two cases follow from that:

- The order of the lines can matter to the picture: a `flow` places shapes of
  the same rank in the order they are declared, and a `free` drawing parks its
  unpinned shapes in that order (§4.4). Where the canonical order would move a
  shape, the shapes and connections keep their written order and the formatter
  says so; everything else is still formatted.
- A name written twice where §4.2 allows one (two pins for one id, two bends
  for one connection) is a file where the later line wins. Moving them would
  change which one wins, so such a file is left as it is.

## 7. The style layer: `style`

```
style {
  theme: default
  dmz   { line: dashed }
  api   { fill: #e3f2fd, color: #0d47a1 }
  edge1 { icon: net/router }
}
```

### 7.1 `theme`

`theme: name` names the theme that resolves every token in this section. One per
file; the last wins.

### 7.2 A rule

```
selector { property: value, property: value }
```

The selector is an identifier — a shape or a group. Declarations are separated by
`,` or `;`. A line this grammar does not match is **ignored** rather than being
an error, so that a file written by a later version still renders here; a reader
SHOULD report it as a diagnostic.

### 7.3 Values: a colour or a token

A value matching `#rgb` or `#rrggbb` is **a colour the author chose**, applied
directly. Any other value is **a token the theme resolves**, and a renderer
passes it on as a name (DocPresenter emits the class `dp-<property>-<value>`).
This split is the whole of the style model: `fill: #e3f2fd` is one drawing's
decision, `fill: changed` is a decision the document makes once, in its theme.

`fill: none` is neither: the shape is not filled at all, and what is behind it
shows through — a frame drawn round a screen, for one.

Recognised properties in version 0.1:

| Property | Colour | Token | Meaning |
|---|:--:|:--:|---|
| `fill` | yes | yes | the shape's interior |
| `line` | yes | yes | its outline. `line: dashed` is the common token |
| `color` | yes | yes | its label |
| `align` | no | yes | where the label sits: `left`, `center`, `right` |
| `icon` | no | — | a picture inside the shape (§7.4) |
| `font` | no | — | the typeface of its label, one family name (`font: "Yu Gothic"`) |
| `font-size` | no | — | the size of its label in units (`font-size: 18`); 6 to 96. The shape is measured at it |
| `enabled` | no | yes | `enabled: false` draws a control that cannot be used: the `disabled` part's look (§7.7) |
| `visible` | no | yes | `visible: false` keeps the shape's room and draws nothing — not what it holds, not its connections (an empty row in a stack). An editor draws nothing either; picked from the source or a table, it shows only the selection outline |
| `opacity` | no | — | how see-through the shape is, 0 to 1 |

A property not listed here is passed through as a token. A reader MUST NOT reject
it.

A `:::class` on a shape (§3.1) names a class the theme resolves, and is the right
place for "this shape means the same as those other three". A rule keyed by id is
the right place for "this one shape is different".

### 7.4 `icon`: a picture, not a shape

```
api    { icon: net/router }
lambda { icon: ./icons/lambda.svg }
```

`icon` takes either:

- **a built-in part name.** Version 0.1 defines ten, all drawn on a 24×24 grid:
  `net/cloud`, `net/internet`, `net/vpn`, `net/router`, `net/switch`,
  `net/firewall`, `net/server`, `net/storage`, `net/user`, `net/mobile`.
- **a path** ending in `.svg`, `.png`, `.jpg`, `.gif` or `.webp`, resolved relative to the `.dgm` file.
- **a name from the repository's icon set.** `.docpresenter/icons.yml`, at the
  repository's root, names the pictures a project uses over and over, one
  `name: path` to a line, the path from the root:

  ```
  # name: picture, from the repository's root
  main-db: assets/icons/db.png
  logo:    assets/logo.svg
  ```

  A drawing then writes `icon: main-db`. The set is looked for in the
  drawing's folder and each folder above it, the first found being the
  repository's. A name in the set is taken before a built-in name of the same
  spelling, so a project can draw its own router. A line that is not
  `name: path`, or whose path is not a picture, is skipped. An editor offers
  the set's pictures as a group of their own, and keeps writing the name.

  A name MAY instead have nothing after its colon and, indented under it, a
  `light:` and a `dark:` path: the light picture is the one drawn, and an
  interactive renderer on a dark screen MAY draw the dark one instead. What is
  printed or exported uses the light one. A name with only a `dark:` has nothing
  to draw on paper and is skipped.

  ```
  brand:
    light: assets/brand.svg
    dark:  assets/brand-dark.svg
  ```

The distinction between §3.1 and this one is deliberate and worth stating,
because it is the answer to "where do the AWS icons go". **Shapes are a
vocabulary**: a dozen of them, fixed, each with a meaning a reader of a flowchart
already knows, and each offered when converting one shape into another. **Parts
are pictures**: there are hundreds, they mean whatever the vendor says they mean,
and a list of hundreds offered alongside "diamond" and "cylinder" makes the
vocabulary unusable. So parts are named or pointed at, and **no vendor icon set
is bundled** — a drawing that wants AWS icons points at the set the author
already has, whose licence is between the author and its owner.

**How large it is drawn.** A picture given by name is an icon: a small square
over the shape's label. A path is a picture in its own right:

- with an empty label (`shot1 [ ]`) it fills the shape's box;
- with a label, on a shape whose size the drawing gives (`@ (0, 0) 320x200`, or
  `320x200` alone), it has the box less the label's lines;
- with a label and no size given, it is drawn as an icon.

It keeps its proportions in every case, centred in the room it has.

An `icon` a renderer cannot resolve MUST be shown as a visible mark and reported
as a diagnostic — never drawn as nothing.

### 7.5 A table that holds its cells

A shape drawn with the table picture (`ui/grid`) that is also the frame of a
`grid` container is a **table**. Its cells are the grid's cells, and what is in
them is shapes like any other — words, a check box, a link, a button:

```
results   grid:
pickHead  label:"選択"
nameHead  label:"氏名"
pick1     checkbox:
name1     body:"山田 太郎"
pick2     checkbox:
name2     body:"鈴木 花子"
sumLabel  label:"件数"
sumValue  body:"2 件"

grid results (cols: pick 40, name 1fr; foot: 1; gap: 4 12; pad: 6) {
  pickHead ; nameHead
  pick1    ; name1
  pick2    ; name2
  sumLabel ; sumValue
}
```

**Rows.** The first `head` rows are headings and the last `foot` rows a footer
(a total, a summary); the rows between are the **body**, the rows a table
repeats. `head` is 1 and `foot` 0 unless written; both are whole numbers, and
a grid with fewer rows than they add up to has as many headings as it has rows
and then as many footer rows as are left. They mean something only for a
table; a reader MUST accept them on any grid.

**Columns.** An entry of `cols` is a width (`40`, `1fr`, `auto`), a name and a
width (`pick 40`), or a name alone, which takes a share as `1fr` does. A name is
written in the characters of an id (§2). Two columns of one grid SHOULD NOT have
the same name.

- The rules between rows and columns run down the middle of the gaps. The
  headings are shaded, and the rule under them and the one over the footer are
  drawn darker; the footer is shaded lightly. A renderer draws them from where
  the cells are, not from fixed artwork.
- A table is **as tall as its rows**: when what it holds needs more room than its
  pin gives, the table grows rather than reporting that it overflows — unless it
  scrolls down (§7.6).
- A table picture that is not a container is drawn as before: a picture saying
  "a table goes here".

**What is an item.** A shape is an item when its style says what kind it is
(`item: 入力`, usually from its part), or when it is written as the `label` part
and names nothing — a label that is an input's caption is that input's name. A
shape's own `item: no` (or `none`) keeps it off the item table, whatever its part
says.

**Items.** On a screen with an item table (`items "…"`), the body of a table
is listed **by column**, not by cell: each column is one item, whatever its
rows hold, named `table.column` — the table's id, a dot, and the column's name,
or its number from 1 when it has none (`results.pick`, `results.2`). The words
in the column's last heading row name it and are where "required" is drawn
after; its number goes over the middle of that heading. A cell of the body is
not an item on its own, and a row of the item table naming one is reported.
The table's alignment for a column is applied to every cell of its body.

What sits in a heading or a footer row and is an item is listed as itself — a
total shown under the rows, a "select all" box in a heading — and named by the
words in the cell before it on its row, as in a form. A column and a shape in a
heading or footer are **numbered under the table**: when the table itself is
item 3, they are `3-1`, `3-2`, … in reading order (the columns left to right,
then the footer). When the table has no number, they count on from the screen's
numbers as any item does. The item table writes the number of each of them `#-#`
— a number under the last `#` above it ([`table.md`](table.md) §2.4) — so that it
numbers them the same way; a reader SHOULD report one written `#`, or a `#-#` of
an item that is not under a numbered table.

### 7.6 An area that scrolls

`scroll` on a container — `scroll: down`, `scroll: right` or `scroll: both`, or
`scroll` alone for the container's own way — says the area is cut off and goes
on. It is as big as its pin or its part makes it, not as big as what it holds;
what is past the fold is not drawn, a bar is drawn along each edge it scrolls
on, and it is never reported as overflowing.

A table that scrolls down keeps its headings at the top and its footer at the
bottom, as a table on a real screen does: only body rows are cut off, a whole
row at a time, and the bar down its side runs from under the headings to over
the footer.

### 7.7 A control that cannot be used

`enabled: false` (or `no`, `off`) on a shape says the control is there but
cannot be used — a button greyed out until a form is filled in. It keeps its
part: a disabled text box is still a text box. It is drawn with the `fill`,
`line`, `color`, `opacity`, `weight`, `font` and `font-size` of the library's
part named `disabled`, laid over the shape's own, so a product decides once
what disabled looks like on its screens. With no such part a renderer greys it
out. A shape drawn as a picture (§7.4) is faded too, unless that part gives an
`opacity`.

A check box or a radio button that is ticked is another picture of the same
control (`ui/check-on`, `ui/radio-on`), so each row of a table can be ticked or
not on its own.

Radio buttons are never used alone: they are the choices of one question. So
the picture `ui/radios` (the shipped part `radios`) is a group of them, drawn
as a GroupBox is — a frame with the caption set into its top edge — and its
choices are its rows, one a line, the one picked marked `*`:

```
sex radios:"性別" {
  - 男性 *
  - 女性
  - 回答しない
}
```

The choices go one under another. `orientation: horizontal` puts them side by
side instead, each as wide as its words, a choice that does not fit starting the
next line; `vertical`, or no `orientation`, is one under another:

```
style {
  sex { orientation: horizontal }
}
```

It is one item of the screen, not three. As HTML it is a `fieldset` with a
`legend` and radio buttons sharing one `name`; as XAML, a `GroupBox` holding
`RadioButton`s of one `GroupName`, in a `StackPanel` that is horizontal when the
choices are side by side.

### 7.8 A note

```
api { note: "JWT を検証する。失敗は 401" }
```

`note` gives a shape a note: words about it, drawn in a balloon beside it with
a tail that reaches it. A note is not a shape — it has no id, no pin and no
line of its own, nothing connects to it and nothing is arranged round it — so
adding one changes the style section and nothing that says what the drawing
is. The value is quoted, `\"` for a quote inside it and `\n` a line break; a
comma, a semicolon or a brace inside the quotes is part of the words. Every
other value of a rule is a word, and quoting it is not needed.

A renderer draws the balloon above the shape, starting three fifths of the way
along it, in front of everything, and counts it in the drawing's size. A shape
that is not drawn (`visible: false`) has its note left out too. An
interactive renderer SHOULD let the reader show or hide every note at once,
and SHOULD let a hidden note still be read from its shape, as a tooltip; a
writer of a document MAY leave the notes out on request, the drawing then
laid out as if it had none.

A **group** takes a note the same way (`back { note: "別チームの管理" }`); the
balloon sits above the group's frame.

**Where the balloon sits.** `note-at: x y` moves the balloon: its top-left
corner is `x` right and `y` down of the top-left corner of the shape (or the
group) it belongs to, in the drawing's units, either number negative. Because
it counts from the shape, moving the shape moves its note with it. The tail
still reaches the shape. An interactive editor SHOULD let the reader drag a
balloon and write `note-at` for where it was dropped, and SHOULD offer to take
it away again, which puts the balloon back in its usual place. `note-at`
without a `note` means nothing.

### 7.9 A gauge

```
cpu@{ shape: gauge, label: "CPU 60%" }
style
cpu { level: 60%, level-from: bottom, level-fill: #ef9a9a }
```

A gauge is a rectangle filled part of the way, to show how full something is or
how far it has got. `level` says how much: `60%`, `60` and `0.6` are the same,
and a value below 0 or above 100% is held at the end. A gauge with no `level` is
empty. `level-from` says which side the filling grows from — `left` (the
default), `right`, `top` or `bottom`. `level-fill` is the colour of the filled
part, a colour or a token as in §7.3; without it a renderer uses a light blue
(`#9cc3ea`) and, in a dark rendering, a darker one. The outline, the fill of the
empty part and the label are those of any rectangle, and the label is drawn in
front of the filling.

`level` is a style key and not part of the label because it is a value a
document changes often, and changing it should not change what the drawing
says it is. A PowerPoint writer draws the filling as a rectangle of its own
under the shape.

## 8. Rendering (informative)

None of this section is required of an implementation. It is here so that two
renderers can agree, and so that a `.dgm` file drawn in one tool does not
surprise its author in another.

DocPresenter's renderer uses, in CSS pixels:

| | |
|---|---|
| Default shape size | 150 × 56 |
| Widest a label may make a shape | 260 |
| Label font size / line height | 14 / 20 |
| Padding inside a shape | 24 |
| Margin around the drawing | 16 |
| Between rows of a computed layout | 72 |
| Between shapes in the same row | 36 |
| Between a group's border and its contents | 20 |
| Extra room for a group's own label | 18 |
| Room a cylinder's lid takes | 24 |
| Room a part's picture takes above its label | 44 |
| Connection label font size | 12 |
| Radius a `flow` connection turns its corners on | 8 |

A shape with no pinned size is measured from its label: the label is broken into
lines by the width of **what it shows**, with the inline marks removed
([`inline-text.md`](inline-text.md) §3), and the shape grows to fit up to the
maximum width.

Connections are routed centre to centre and clipped at the two outlines. In a
`free` drawing the route is a straight line. In a `flow` it runs only up, down
and across: between shapes one above the other it leaves through the bottom,
turns across half way down the gap and enters through the top (sideways for
shapes side by side), and ends already in line are joined straight. Where that
route would cross another shape — which pinning makes possible — it detours
through a channel beside the drawing rather than through it.

Two connections between the same two shapes — `a -> b` and `b -> a`, in any
section — are drawn side by side, 18 apart (26 when either has a label), rather
than one on top of the other. A connection with a bend written for it is left
where its author put it.

In a `flow`, every corner of a connection — computed or written as a bend — is
drawn turning on a short curve of the radius above, tighter where a segment is
too short for it. This is drawing only: the corners are still the points the
route and the file hold, so it is not the curved connection §9 leaves out.

`flow` computes positions by ranking shapes along the connections, then placing
each rank as a row — or as a column, in a flow that runs across the page (§3.5).
There a connection leaves and enters through the sides, and detours above and
below the drawing instead of beside it. Pins override the result, which means a pinned shape can pull
a line across the drawing; that is the author's choice and the renderer does not
second-guess it.

## 9. Not in version 0.1

Stated so that an implementer knows these are absent rather than undocumented:
ports on a shape (`web.right -> api.left`), nested groups, layers,
curved connections (as opposed to the rounded corners of §8), `-.-` (dashed,
no arrowhead), and any way to set a font.
