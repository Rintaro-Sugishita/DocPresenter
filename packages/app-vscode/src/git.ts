// Git, run as a program on this machine.
//
// The web build (VS Code for the Web) swaps this module for web/git.ts,
// which has no git to run: every caller already treats "no answer" as
// "not a repository", so the features that lean on git fall quiet there
// rather than fail.

import { execFile } from 'node:child_process';

/**
 * The commit the folder is at, and whether its files are that commit. Empty
 * when it is not a repository or git is not there: the build then says nothing
 * about a commit rather than a wrong one.
 */
export async function gitState(folder: string): Promise<{ commit?: string; clean?: boolean }> {
  const commit = (await git(folder, ['rev-parse', 'HEAD']))?.trim();
  if (!commit) return {};
  const status = await git(folder, ['status', '--porcelain']);
  return status === undefined ? { commit } : { commit, clean: status.trim() === '' };
}

/** What git prints, or undefined when it fails or is not there. `input` is given it on its standard input. */
export function git(folder: string, args: readonly string[], input?: string): Promise<string | undefined> {
  return new Promise(done => {
    const child = execFile('git', [...args], { cwd: folder, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
      (error, out) => done(error ? undefined : out));
    if (input !== undefined) child.stdin?.end(input, 'utf8');
  });
}
