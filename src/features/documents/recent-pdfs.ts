import { alsoClear } from "../../app/queryClient";
import type { PdfFile } from "../../components/print/pdf-actions";
import { lastOpened } from "../sales/last-opened";
import type { PdfKeeper } from "./export/made-pdf";

// The PDFs drawn from the last two Word files opened on a document's page, by the
// version they show, so coming back to one doesn't draw it again. They go when the
// tab closes or the person signs out.
const recent = lastOpened<{ file: PdfFile }>(2, ({ file }) => URL.revokeObjectURL(file.url));
alsoClear(() => recent.clear());

export const recentPdfs: PdfKeeper = {
  file: (versionId) => recent.get(versionId)?.file ?? null,
  keep(versionId, file) {
    const kept = recent.get(versionId);
    if (kept) {
      // Made once more, with Try again.
      URL.revokeObjectURL(kept.file.url);
      kept.file = file;
    } else recent.open(versionId, () => ({ file }));
    return true;
  },
};
