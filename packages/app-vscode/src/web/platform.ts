// The web build's answer to platform.ts: this is VS Code for the Web.
import type * as Desktop from '../platform.js';

export const onWeb: typeof Desktop.onWeb = true;
