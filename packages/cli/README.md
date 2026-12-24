# docpresenter

The command line of [DocPresenter](https://github.com/Rintaro-Sugishita/DocPresenter):
design documents written as Markdown, with drawings (`.dgm`) and tables (`.table`)
kept as files of their own, exported to the formats people read them in.

```sh
npm install -g docpresenter
docpresenter export docs/design.md --to html,pdf,pptx
```

or without installing:

```sh
npx docpresenter check
```

It does from a terminal or a CI job what the [VS Code extension](https://marketplace.visualstudio.com/items?itemName=rintaro-sugishita.docpresenter)
does from its menus, with the same build, so both write the same files.

## Requirements

- **Node.js 22** or later.
- **Chrome or Microsoft Edge**, for PDFs, PNGs and Mermaid drawings — they are laid out
  in a browser this machine already has; none is downloaded. Point to another with
  `--chromium <path>` or the `DOCPRESENTER_CHROMIUM` environment variable.
  HTML, PowerPoint, SVG and the table formats need no browser.

## Commands

| Command | What it does |
|---|---|
| `docpresenter export [<file\|folder>...]` | Writes `.md` as HTML, PDF or PPTX, `.dgm` as SVG or PNG, `.table` as JSON, CSV, TSV or xlsx (`--to`) |
| `docpresenter check [<file\|folder>...]` | Reads everything as a build would and reports what is wrong as `path:line:column`; exits 1 on errors (`--strict`: on warnings too) |
| `docpresenter index [--out <file>]` | Writes the whole workspace's index as JSON — documents, labels, the references between them, and review comments — for programs such as a project tracker |
| `docpresenter format [<file\|folder>...]` | Puts `.dgm` drawings into their canonical form (`--write`, or `--check` for CI) |
| `docpresenter import <file.pptx\|file.pdf>...` | Reads drawings edited in PowerPoint back, or a PDF's annotations in as review comments |
| `docpresenter init --title <title>` | Sets a folder up as a workspace |
| `docpresenter new doc <file> --title <title>` | A new document from the templates |
| `docpresenter new diagram <file>` | A new drawing (`--kind flow\|swim\|free\|screen`) |

Nothing named means the whole workspace (the folder with `.docpresenter/` or `.git`).
`docpresenter --help` lists every option. Messages are in Japanese or English, as the
machine is set; `--lang ja|en` chooses.

Exit codes: `0` success, `1` a problem in the files, `2` a mistake in the command.

### In CI

```yaml
- run: npx docpresenter check --strict
- run: npx docpresenter export --to pdf --out out/pdf
```

## Licence

Free to use, including commercially, and to redistribute unmodified; not to modify.
See [LICENSE.md](LICENSE.md). The third-party software inside the bundle is listed,
with its licences, in `media/THIRD-PARTY-NOTICES.md`.

---

## 日本語

[DocPresenter](https://github.com/Rintaro-Sugishita/DocPresenter) のコマンドライン版です。
Markdown で書いた設計書（図は `.dgm`、表は `.table` の別ファイル）を、HTML・PDF・PowerPoint
などへ書き出し、CI で検査できます。VS Code 拡張と同じビルドを使うので、出力は同じです。

```sh
npm install -g docpresenter
docpresenter export docs/design.md --to html,pdf
docpresenter check --strict
```

- Node.js 22 以上が必要です。
- PDF・PNG・Mermaid の描画には、この機械の Chrome か Edge を使います（ダウンロードはしません）。
  別のブラウザは `--chromium <path>` か環境変数 `DOCPRESENTER_CHROMIUM` で指定します。
- 使い方の一覧は `docpresenter --help` で出ます。
