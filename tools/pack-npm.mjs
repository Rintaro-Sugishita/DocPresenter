// Lays out the commands as npm packages and packs each into a .tgz:
//
//   node tools/pack-npm.mjs     (npm run pack:npm builds first, then runs this)
//     -> out/npm/<name>/            the folder `npm publish` is run on
//     -> out/npm/<name>-<version>.tgz
//
// The workspace packages stay private: they hold the TypeScript and depend on
// the other workspace packages, none of which are on npm. What goes on npm is
// the bundle tools/build-cli.mjs makes from them — our own code inside it,
// playwright-core (which drives the browser PDFs and PNGs are drawn in) as the
// one dependency — with a package.json written for it here, LICENSE.md and the
// README. Laying it out apart, rather than publishing the workspace folder,
// means nothing a workspace needs (dist/, src/, the links) can leak onto npm.
//
// Publish a laid-out folder with `npm publish out/npm/<name>` (see
// design/packaging.md §8). The version is the workspace package's.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

const REPOSITORY = 'https://github.com/Rintaro-Sugishita/DocPresenter';

const PACKAGES = [
  {
    from: 'packages/cli',
    name: 'docpresenter',
    bin: { docpresenter: 'media/docpresenter.mjs' },
    description: 'Export, check, format and import DocPresenter design documents — Markdown with diagrams (.dgm) and tables (.table) — from the command line: HTML, PDF, PowerPoint, SVG, PNG, JSON, CSV and Excel.',
    keywords: ['docpresenter', 'markdown', 'design-document', 'diagram', 'pdf', 'pptx', 'cli', 'docs-as-code'],
  },
  {
    from: 'packages/dgm',
    // `dgm` is taken on npm. The drawing side's own command waits for a name;
    // until then, `docpresenter` does everything `dgm` does to a .dgm file.
    name: undefined,
    bin: { dgm: 'media/dgm.mjs' },
    description: 'Export, check and format DocPresenter .dgm drawings from the command line: SVG and PNG.',
    keywords: ['docpresenter', 'dgm', 'diagram', 'svg', 'cli'],
  },
];

const OUT = 'out/npm';
mkdirSync(OUT, { recursive: true });

for (const one of PACKAGES) {
  if (one.name === undefined) {
    console.log(`${one.from}: npm の名前が決まっていないので飛ばします`);
    continue;
  }
  const workspace = JSON.parse(readFileSync(join(one.from, 'package.json'), 'utf8'));
  for (const file of Object.values(one.bin)) {
    if (!existsSync(join(one.from, file))) throw new Error(`${join(one.from, file)} がありません。先に npm run build:cli を実行してください`);
  }
  const readme = join(one.from, 'README.md');
  if (!existsSync(readme)) throw new Error(`${readme} がありません`);

  const dir = join(OUT, one.name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(join(one.from, 'media'), join(dir, 'media'), { recursive: true });
  copyFileSync(readme, join(dir, 'README.md'));
  copyFileSync('LICENSE.md', join(dir, 'LICENSE.md'));

  const manifest = {
    name: one.name,
    version: workspace.version,
    description: one.description,
    keywords: one.keywords,
    homepage: `${REPOSITORY}#readme`,
    bugs: { url: `${REPOSITORY}/issues` },
    repository: { type: 'git', url: `git+${REPOSITORY}.git`, directory: one.from },
    license: 'SEE LICENSE IN LICENSE.md',
    author: 'Rintaro Sugishita',
    type: 'module',
    bin: one.bin,
    files: ['media/'],
    engines: workspace.engines,
    // Only what is outside the bundle. Our own packages are inside it.
    dependencies: Object.fromEntries(Object.entries(workspace.dependencies ?? {})
      .filter(([name]) => !name.startsWith('@docpresenter/'))),
  };
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const packed = execSync(`npm pack --silent --pack-destination ..`, { cwd: dir, encoding: 'utf8' }).trim().split('\n').pop();
  console.log(`${dir}/ と ${OUT}/${packed} を生成（${one.name}@${manifest.version}）`);
}
