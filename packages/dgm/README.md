# docpresenter-dgm

The drawing side of [DocPresenter](https://github.com/Rintaro-Sugishita/DocPresenter)
on its own: the `dgm` command, which exports, checks and formats `.dgm` drawings —
diagrams written as text, diffable in Git.

```sh
npm install -g docpresenter-dgm
dgm export diagrams/login-flow.dgm --to svg,png
```

or without installing:

```sh
npx -p docpresenter-dgm dgm check
```

The package is `docpresenter-dgm`; the command it installs is `dgm`.
For documents as well as drawings, install [`docpresenter`](https://www.npmjs.com/package/docpresenter)
instead: `docpresenter export a.dgm` writes the same file as `dgm export a.dgm`.
The [VS Code extension](https://marketplace.visualstudio.com/items?itemName=rintaro-sugishita.docpresenter-diagram)
draws and edits the same files on a canvas.

## Requirements

- **Node.js 22** or later.
- **Chrome or Microsoft Edge**, for PNGs only — they are drawn in a browser this machine
  already has; none is downloaded. Point to another with `--chromium <path>` or the
  `DOCPRESENTER_CHROMIUM` environment variable. SVG needs no browser.

## Commands

| Command | What it does |
|---|---|
| `dgm export [<file\|folder>...]` | Writes drawings as SVG or PNG (`--to svg,png`; SVG when absent) |
| `dgm check [<file\|folder>...]` | Reads every drawing and reports what is wrong as `path:line:column`; exits 1 on errors (`--strict`: on warnings too) |
| `dgm format [<file\|folder>...]` | Puts drawings into their canonical form (`--write`, or `--check` for CI) |
| `dgm items [<file\|folder>...]` | Lists a screen's items in its item table, in the screen's order (`--write`, `--check`, `--create`) |
| `dgm new <file>` | A new drawing (`--kind flow\|swim\|free\|screen`) |

Nothing named means the whole workspace (the folder with `.docpresenter/` or `.git`).
`dgm --help` lists every option. Messages are in Japanese or English, as the machine
is set; `--lang ja|en` chooses.

Exit codes: `0` success, `1` a problem in the files, `2` a mistake in the command.

### In CI

```yaml
- run: npx -p docpresenter-dgm dgm format --check
- run: npx -p docpresenter-dgm dgm export --to svg --out out/diagrams
```

## Licence

Free to use, including commercially, and to redistribute unmodified; not to modify.
See [LICENSE.md](LICENSE.md). The third-party software inside the bundle is listed,
with its licences, in `media/THIRD-PARTY-NOTICES.md`.

---

## 日本語

[DocPresenter](https://github.com/Rintaro-Sugishita/DocPresenter) の作図側だけを取り出したコマンド `dgm` です。
テキストで書く図 `.dgm` を SVG・PNG に書き出し、検査し、整形します。

```sh
npm install -g docpresenter-dgm
dgm export diagrams/login-flow.dgm --to svg,png
dgm format --check
```

- パッケージ名は `docpresenter-dgm`、入るコマンドは `dgm` です。
- 設計書（.md）も扱うなら [`docpresenter`](https://www.npmjs.com/package/docpresenter) を入れてください。
  `docpresenter export a.dgm` でも同じ図が書き出せます。
- Node.js 22 以上が必要です。PNG の描画だけ、この機械の Chrome か Edge を使います（ダウンロードはしません）。
- 使い方の一覧は `dgm --help` で出ます。
