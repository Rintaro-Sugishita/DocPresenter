// Raises the version of the two VS Code extensions, DocPresenter and
// DocPresenter Diagram, which are always released together at one version
// (.github/workflows/vscode.yml checks both against the ext-v<version> tag).
//
// The Marketplace tells a release from a pre-release by the minor number
// (vscode.yml): even minor = release, odd minor = pre-release. So the next
// version depends on which one is wanted:
//
//   node tools/bump-version.mjs release   0.2.7 -> 0.2.8   (even minor: patch + 1)
//                                         0.3.1 -> 0.4.0   (odd minor: next even minor)
//   node tools/bump-version.mjs pre       0.2.7 -> 0.3.0   (even minor: next odd minor)
//                                         0.3.0 -> 0.3.1   (odd minor: patch + 1)
//   node tools/bump-version.mjs major     0.2.7 -> 1.0.0   (a release)
//   node tools/bump-version.mjs 0.4.0     exactly that
//   node tools/bump-version.mjs           asks: release or pre-release
//   add --force to allow a version not higher than the current one
//
// Edits packages/app-vscode/package.json, packages/app-vscode-diagram/package.json
// and their entries in package-lock.json, as text: formatting and line endings
// stay as they are. Nothing is committed or tagged. The CLI packages (cli, dgm)
// have versions of their own and are not touched.
//
// Run by tools\bump-version.cmd.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packages = ['packages/app-vscode', 'packages/app-vscode-diagram'];
const lockFile = 'package-lock.json';

const args = process.argv.slice(2);
const force = args.includes('--force');
let bump = args.find((a) => a !== '--force');

function fail(message) {
  console.error(`[ERROR] ${message}`);
  process.exit(1);
}

const parse = (v) => v.split('.').map(Number);
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const kind = (v) => (parse(v)[1] % 2 === 1 ? 'プレリリース' : 'リリース');

// ---- Read the current versions: both extensions must agree ------------------
const versionLine = /^(\s*"version":\s*")(\d+\.\d+\.\d+)(")/m;
const files = packages.map((dir) => {
  const path = join(root, dir, 'package.json');
  const text = readFileSync(path, 'utf8');
  const m = text.match(versionLine);
  if (!m) fail(`${dir}/package.json に "version": "X.Y.Z" が見つかりません。`);
  return { dir, path, text, version: m[2] };
});
const current = files[0].version;
for (const f of files) {
  if (f.version !== current) {
    fail(`版がそろっていません: ${files.map((x) => `${x.dir} ${x.version}`).join(', ')}。X.Y.Z を指定してそろえてください。`);
  }
}
const [major, minor, patch] = parse(current);
const odd = minor % 2 === 1;
const nextRelease = odd ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
const nextPre = odd ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;

// ---- No argument: ask -----------------------------------------------------------
if (bump === undefined) {
  if (!process.stdin.isTTY) fail('引数がありません: release / pre / major / X.Y.Z のいずれかを指定してください。');
  console.log(`現在の版: ${current}（${kind(current)}）`);
  console.log(`  [R] リリース       -> ${nextRelease}`);
  console.log(`  [P] プレリリース   -> ${nextPre}`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question('どちらにしますか？ [R/P]（それ以外で中止）: ')).trim().toLowerCase();
  rl.close();
  if (answer === 'r') bump = 'release';
  else if (answer === 'p') bump = 'pre';
  else {
    console.log('中止しました。何も書き換えていません。');
    process.exit(1);
  }
}

// ---- Work out the new version -------------------------------------------------
let next;
if (bump === 'release') next = nextRelease;
else if (bump === 'pre' || bump === 'prerelease') next = nextPre;
else if (bump === 'major') next = `${major + 1}.0.0`;
else if (/^\d+\.\d+\.\d+$/.test(bump)) next = bump;
else fail(`引数は release / pre / major / X.Y.Z のいずれかです: ${bump}`);

if (compare(parse(next), parse(current)) <= 0 && !force) {
  fail(`新しい版 ${next} が現在の版 ${current} 以下です。Marketplace は同じ番号・小さい番号を受け付けません（承知の上なら --force）。`);
}

// ---- Write ----------------------------------------------------------------------
for (const f of files) {
  writeFileSync(f.path, f.text.replace(versionLine, `$1${next}$3`));
}

// In package-lock.json, the "version" line inside each "packages/<dir>": { ... } entry.
const lockPath = join(root, lockFile);
let lock = readFileSync(lockPath, 'utf8');
for (const dir of packages) {
  const entry = new RegExp(`("${dir.replace(/[/.]/g, '\\$&')}":\\s*\\{[^{}]*?"version":\\s*")(\\d+\\.\\d+\\.\\d+)(")`);
  if (!entry.test(lock)) fail(`${lockFile} に "${dir}" の version が見つかりません（package.json は書き換え済み。npm install で直してください）。`);
  lock = lock.replace(entry, `$1${next}$3`);
}
writeFileSync(lockPath, lock);

console.log('');
console.log(`DocPresenter extensions: ${current} -> ${next}（${kind(next)}）`);
for (const f of files) console.log(`  ${f.dir}/package.json`);
console.log(`  ${lockFile}`);
console.log('');
console.log(`次: コミット → タグ ext-v${next} を push（CI が Marketplace へ${kind(next)}として公開）`);
