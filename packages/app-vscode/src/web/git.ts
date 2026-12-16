// The web build's git: there is none to run in a browser worker.
//
// Every caller reads "no answer" as "not a repository", so the build writes
// no commit and a review comment keeps no snapshot; nothing fails.
import type * as Desktop from '../git.js';

export const git: typeof Desktop.git = async () => undefined;

export const gitState: typeof Desktop.gitState = async () => ({});
