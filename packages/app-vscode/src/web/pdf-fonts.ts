// The web build's fonts for a PDF: a browser worker cannot read the system's
// font files, and the extension ships none (pdf-fonts.ts says why), so a PDF
// is not written here. HTML is, and a browser prints that to PDF.
import type * as Desktop from '../pdf-fonts.js';
import { t } from '../l10n.js';

export const systemFonts: typeof Desktop.systemFonts = async () => {
  throw new Error(t('vscode.web.noPdf'));
};
