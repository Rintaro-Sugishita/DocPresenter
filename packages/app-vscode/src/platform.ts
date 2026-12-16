// Which build of the extension this is.
//
// The desktop build runs in Node and has the machine: git, Excel, the system's
// fonts. The web build (VS Code for the Web: vscode.dev, github.dev) runs in
// a browser worker and has only what VS Code hands it. tools/build-vscode.mjs
// swaps this module for web/platform.ts in that build, along with the other
// modules that need the machine (WEB_SWAPS there).

/** True in VS Code for the Web, where the features that need the machine are left out. */
export const onWeb: boolean = false;
