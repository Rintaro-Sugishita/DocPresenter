// The web build's "changes since a version": the earlier versions are read
// with git, which a browser worker cannot run.
import type * as Desktop from '../changes-command.js';
import { sayDesktopOnly } from './unavailable.js';

export const exportChanges: typeof Desktop.exportChanges = async () => { sayDesktopOnly(); };
