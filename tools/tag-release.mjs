// Tags the extensions' version as ext-v<version> and pushes the tag, which
// makes .github/workflows/vscode.yml publish both extensions to the
// Marketplace (odd minor = pre-release, even minor = release).
//
//   node tools/tag-release.mjs                  shows what will be tagged, asks, then tags and pushes
//   node tools/tag-release.mjs --dry-run        shows it and stops
//   node tools/tag-release.mjs --yes            does not ask
//   node tools/tag-release.mjs --branch <name>  tags origin/<name>, whatever it holds
//
// Releases go into main; a pre-release is gathered on a branch of its own,
// release-<version>, and goes into main only with the release after it. So
// the commit tagged is found among origin/main and origin/release-*, read
// after a fetch, not from this checkout: of those whose version has no tag
// yet, the highest version, main when main has the same one. Whatever branch
// is checked out, the tag goes on what origin holds. It stops when the two
// extensions disagree on a branch, or when nothing has a version left to tag
// (it is out already: raise it with tools\bump-version.cmd).
//
// Run by tools\tag-release.cmd.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packages = ['packages/app-vscode', 'packages/app-vscode-diagram'];

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const yes = args.includes('--yes');
const branchAt = args.indexOf('--branch');
const asked = branchAt >= 0 ? args[branchAt + 1] : undefined;
if (branchAt >= 0 && (!asked || asked.startsWith('--'))) fail('--branch にはブランチ名を付けてください（例: --branch release-0.3.2）。');
args.forEach((a, i) => {
  if (a !== '--dry-run' && a !== '--yes' && a !== '--branch' && !(branchAt >= 0 && i === branchAt + 1)) fail(`知らない引数です: ${a}（--dry-run / --yes / --branch <名前>）`);
});

function fail(message) {
  console.error(`[ERROR] ${message}`);
  process.exit(1);
}

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitLoud = (...a) => execFileSync('git', a, { cwd: root, stdio: 'inherit' });
const versionOf = (text) => JSON.parse(text).version;

// ---- The versions on origin ------------------------------------------------------
console.log(`git fetch origin ...`);
try {
  gitLoud('fetch', '--prune', '--tags', 'origin');
} catch {
  fail('git fetch に失敗しました。');
}

/** The two extensions' version on a branch of origin; undefined when they are not both there. */
function versionAt(ref) {
  let found;
  try {
    found = packages.map((dir) => ({ dir, version: versionOf(git('show', `${ref}:${dir}/package.json`)) }));
  } catch {
    return undefined;
  }
  const version = found[0].version;
  if (found.some((f) => f.version !== version)) {
    fail(`${ref} で版がそろっていません: ${found.map((f) => `${f.dir} ${f.version}`).join(', ')}`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`${ref} の版 ${version} は major.minor.patch ではありません。`);
  return version;
}

/** Whether ext-v<version> is there already, here or on origin: that version is out. */
const remoteTags = new Set(git('ls-remote', '--tags', 'origin', 'refs/tags/ext-v*').split('\n')
  .map((line) => line.split('\t')[1]).filter(Boolean).map((ref) => ref.replace(/^refs\/tags\//, '').replace(/\^\{\}$/, '')));
const localTags = new Set(git('tag', '--list', 'ext-v*').split('\n').filter(Boolean));
const tagged = (version) => remoteTags.has(`ext-v${version}`) || localTags.has(`ext-v${version}`);

const compare = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

const branches = asked !== undefined ? [`origin/${asked}`]
  : ['origin/main', ...git('for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/release-*').split('\n').filter(Boolean)];
const candidates = branches
  .map((ref) => ({ ref, version: versionAt(ref) }))
  .filter((one) => one.version !== undefined);
if (asked !== undefined && candidates.length === 0) fail(`origin/${asked} がないか、拡張の package.json がありません。`);

console.log('');
for (const one of candidates) {
  console.log(`  ${one.ref.padEnd(24)} ${one.version}${tagged(one.version) ? '（公開済み）' : ''}`);
}
const open = candidates.filter((one) => !tagged(one.version));
if (open.length === 0) {
  const where = asked !== undefined ? `origin/${asked}` : 'main にも release-* にも';
  fail(`${where}まだタグの無い版がありません（公開済みです）。tools\\bump-version.cmd で版を上げ、`
    + 'プレリリースは release-<版> ブランチに、リリースは main に入れてから実行してください。');
}
// The highest version not out yet; main before a branch holding the same.
open.sort((a, b) => compare(b.version, a.version) || (a.ref === 'origin/main' ? -1 : b.ref === 'origin/main' ? 1 : 0));
const { ref: base, version } = open[0];
const tag = `ext-v${version}`;
const kind = Number(version.split('.')[1]) % 2 === 1 ? 'プレリリース' : 'リリース';

// ---- Show what will be done ---------------------------------------------------
const commit = git('log', '-1', '--format=%h %s', base);
console.log('');
console.log(`  タグ      ${tag}（${kind}として公開）`);
console.log(`  コミット  ${base} = ${commit}`);
for (const dir of packages) {
  // A bump made here but not merged yet would not be in the tag: say so.
  const here = versionOf(readFileSync(join(root, dir, 'package.json'), 'utf8'));
  if (here !== version) console.log(`  注意: 手元の ${dir} は ${here} です（${base} は ${version}）。手元の版上げは origin のブランチに入るまでタグに含まれません。`);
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
