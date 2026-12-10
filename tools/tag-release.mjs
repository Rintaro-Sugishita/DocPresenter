// Tags the extensions' version on origin/main as ext-v<version> and pushes the
// tag, which makes .github/workflows/vscode.yml publish both extensions to the
// Marketplace (odd minor = pre-release, even minor = release).
//
//   node tools/tag-release.mjs            shows what will be tagged, asks, then tags and pushes
//   node tools/tag-release.mjs --dry-run  shows it and stops
//   node tools/tag-release.mjs --yes      does not ask
//
// The version is read from origin/main after a fetch, not from this checkout,
// so whatever branch is checked out, the tag goes on what main holds. It stops
// when the two extensions disagree or when the tag already exists here or on
// origin (that version is out already: raise it with tools\bump-version.cmd).
//
// Run by tools\tag-release.cmd.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packages = ['packages/app-vscode', 'packages/app-vscode-diagram'];
const base = 'origin/main';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const yes = args.includes('--yes');
for (const a of args) if (a !== '--dry-run' && a !== '--yes') fail(`知らない引数です: ${a}（--dry-run / --yes）`);

function fail(message) {
  console.error(`[ERROR] ${message}`);
  process.exit(1);
}

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitLoud = (...a) => execFileSync('git', a, { cwd: root, stdio: 'inherit' });
const versionOf = (text) => JSON.parse(text).version;

// ---- The version on origin/main ---------------------------------------------
console.log(`git fetch origin ...`);
try {
  gitLoud('fetch', '--tags', 'origin');
} catch {
  fail('git fetch に失敗しました。');
}
const found = packages.map((dir) => ({ dir, version: versionOf(git('show', `${base}:${dir}/package.json`)) }));
const version = found[0].version;
if (found.some((f) => f.version !== version)) {
  fail(`${base} で版がそろっていません: ${found.map((f) => `${f.dir} ${f.version}`).join(', ')}`);
}
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`${base} の版 ${version} は major.minor.patch ではありません。`);
const tag = `ext-v${version}`;
const kind = Number(version.split('.')[1]) % 2 === 1 ? 'プレリリース' : 'リリース';

// ---- The tag must be new -------------------------------------------------------
let local = '';
try {
  local = git('rev-parse', '-q', '--verify', `refs/tags/${tag}`);
} catch {
  // not here: fine
}
const remote = git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`);
if (local || remote) {
  fail(`タグ ${tag} はもう${remote ? ' origin に' : '手元に'}あります。この版は公開済みのはずです。tools\\bump-version.cmd で版を上げ、main に入れてから実行してください。`);
}

// ---- Show what will be done ---------------------------------------------------
const commit = git('log', '-1', '--format=%h %s', base);
console.log('');
console.log(`  タグ      ${tag}（${kind}として公開）`);
console.log(`  コミット  ${base} = ${commit}`);
for (const dir of packages) {
  // A bump made here but not merged yet would not be in the tag: say so.
  const here = versionOf(readFileSync(join(root, dir, 'package.json'), 'utf8'));
  if (here !== version) console.log(`  注意: 手元の ${dir} は ${here} です（${base} は ${version}）。手元の版上げは main に入るまでタグに含まれません。`);
}
console.log('');
if (dryRun) {
  console.log('--dry-run なので、ここで止めます。');
  process.exit(0);
}
if (!yes) {
  if (!process.stdin.isTTY) fail('確認できません: 対話で実行するか --yes を付けてください。');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`${tag} を付けて push し、Marketplace へ公開しますか？ [y/N]: `)).trim().toLowerCase();
  rl.close();
  if (answer !== 'y') {
    console.log('中止しました。タグは付けていません。');
    process.exit(1);
  }
}

// ---- Tag and push ---------------------------------------------------------------
gitLoud('tag', tag, base);
try {
  gitLoud('push', 'origin', `refs/tags/${tag}`);
} catch {
  try { git('tag', '-d', tag); } catch {}
  fail(`push に失敗しました。手元のタグ ${tag} は消しました。`);
}

let actions = '';
const url = git('remote', 'get-url', 'origin').replace(/\.git$/, '');
const m = url.match(/github\.com[:/](.+\/.+)$/);
if (m) actions = `https://github.com/${m[1]}/actions/workflows/vscode.yml`;
console.log('');
console.log(`${tag} を push しました。CI が ${kind}として公開します。`);
if (actions) console.log(`  進み具合: ${actions}`);
