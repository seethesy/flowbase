import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ANNOTATED_GROUP, areaPhotoGroups, type BeoView } from "../../../shared/beo";
import { formatBusinessDateTime } from "../../../shared/time";
import { T } from "../../app/copy";
import { useBusinessSettings } from "../../services/settings";
import { attachmentsApi } from "../../services/attachments";
import { DownloadMenu } from "../documents/export/download-menu";
import { saveBlob } from "../documents/export/download";
import { beoFileName, type ExportFormat } from "../documents/export/file-names";
import { pagedPdf, settled } from "../documents/export/html-pdf";
import { imageFromUrl } from "../documents/export/images";
import { writeDocx } from "../documents/export/docx-writer";
import { beoDocModel, type BeoPhotos } from "./beo-docx";
import { BeoPrintDocument } from "./beo-print";

// Download on the BEO page and its print view. PDF: the print layout
// drawn in the browser, page by page with the header and footer on
// each page, not the print dialog. Word: the same BEO data in the same parts.

const PRINT_WIDTH = 816;
const photoGroups = [ANNOTATED_GROUP, ...areaPhotoGroups.setup.map((g) => g.group), ...areaPhotoGroups.layout.map((g) => g.group)];

async function loadPhotos(view: BeoView): Promise<BeoPhotos> {
  const areas = [...view.content.layout.areas, ...view.content.setupCleanup.areas];
  const photos: BeoPhotos = {};
  await Promise.all(areas.map(async (area) => {
    const files = (await attachmentsApi.list("beo_area", area.id)).filter((file) => file.kind === "photo" && photoGroups.includes(file.group ?? ""));
    for (const file of files) {
      const url = file.urls.display ?? file.urls.thumb;
      const image = url ? await imageFromUrl(url, file.caption || `${area.name}: ${file.fileName}`) : null;
      if (!image) continue;
      ((photos[area.id] ??= {})[file.group ?? ""] ??= []).push(image);
    }
  }));
  return photos;
}

export function BeoDownloadMenu({ view }: { view: BeoView }) {
  const { download, drawer } = useBeoDownload(view);
  return (
    <>
      <DownloadMenu label={`BEO ${view.content.event.title}`} onDownload={download}
        note={<T id="beo.download.browser-pdf-note">The PDF is made in your browser from the print layout.</T>} />
      {drawer}
    </>
  );
}

// The download itself, also behind the BEO page's More menu:
// download(format) and the off-screen printout it lays out (render `drawer`).
export function useBeoDownload(view: BeoView) {
  const { company } = useBusinessSettings();
  // While a PDF is made, a copy of the printout is laid out off-screen.
  const [drawing, setDrawing] = useState<{ printedAt: string } | null>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const mounted = useRef<(() => void) | null>(null);
  const title = view.content.event.title;

  const pdf = async (printedAt: string) => {
    const ready = new Promise<void>((resolve) => { mounted.current = resolve; });
    setDrawing({ printedAt });
    try {
      await ready;
      const root = host.current!;
      await settled(root);
      const body = root.querySelector<HTMLElement>(".print-body");
      if (!body) throw new Error("The BEO could not be laid out.");
      // The header on page 1 only, as in the print view.
      return await pagedPdf([{ body, header: root.querySelector<HTMLElement>(".print-header"), footer: root.querySelector<HTMLElement>(".print-footer"), headerOnce: true, pageNumbers: true }]);
    } finally {
      setDrawing(null);
    }
  };
  const word = async (printedAt: string) => {
    const [photos, logo] = await Promise.all([loadPhotos(view), company.logo ? imageFromUrl(company.logo, `${company.name} logo`) : null]);
    return writeDocx(beoDocModel(view, {
      printedAt,
      photos,
      company: { name: company.name, salesContact: company.salesContact, website: company.website, logo },
    }));
  };
  const download = async (format: ExportFormat) => {
    const printedAt = formatBusinessDateTime(new Date());
    saveBlob(format === "pdf" ? await pdf(printedAt) : await word(printedAt), beoFileName(title, format));
  };

  const drawer = drawing && createPortal(
    <div aria-hidden="true" className="beo-pdf-host theme-light" style={{ position: "fixed", left: -20000, top: 0, width: PRINT_WIDTH, background: "#fff" }}
      ref={(node) => {
        host.current = node;
        if (node) mounted.current?.();
      }}>
      <BeoPrintDocument view={view} printedAt={drawing.printedAt} />
    </div>,
    document.body,
  );
  return { download, drawer };
}
