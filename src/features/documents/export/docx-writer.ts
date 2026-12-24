import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  HorizontalPositionAlign,
  HorizontalPositionRelativeFrom,
  ImageRun,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalPositionAlign,
  VerticalPositionRelativeFrom,
  WidthType,
  type ParagraphChild,
} from "docx";
import { FALLBACK_FONT, fallbackPieces, keepsLines, keepsWithNext, POOR_GLYPHS, type DocBlock, type DocCell, type DocFrame, type DocInline, type DocModel, type DocPage, type DocParagraph, type DocTable } from "../../../../shared/doc-model";
import { currentCrmName } from "../../../app/crm-name";

// The .docx writer (the `docx` library, in the browser). US Letter with
// one-inch margins; content width 6.5 in = 9360 twips. The Word editor saves edits
// through it.
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const CONTENT_TWIPS = 9360;
// Images wider than the text column are scaled down to fit it.
const CONTENT_PX = 624;

const headings = [
  HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6,
] as const;
const alignments = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
} as const;

// The page's text width (twips and pixels) for a structured document.
type Frame = { twips: number; px: number };
const defaultFrame: Frame = { twips: CONTENT_TWIPS, px: CONTENT_PX };
const frameOf = (page?: DocPage): Frame => {
  if (!page) return defaultFrame;
  const twips = Math.round(12240 - (page.margins.left + page.margins.right) * 20);
  return { twips, px: Math.round((twips / 1440) * 96) };
};
let frame = defaultFrame;

const shade = (fill: string) => ({ type: ShadingType.CLEAR, fill, color: "auto" });

function inline(part: DocInline & { font?: string }): ParagraphChild {
  if (part.kind === "lineBreak") return new TextRun({ text: "", break: 1 });
  if (part.kind === "image") {
    const scale = part.width > frame.px ? frame.px / part.width : 1;
    return new ImageRun({
      type: part.type,
      data: part.data,
      transformation: { width: Math.max(1, Math.round(part.width * scale)), height: Math.max(1, Math.round(part.height * scale)) },
      altText: part.alt ? { name: part.alt, description: part.alt, title: part.alt } : undefined,
    });
  }
  // A tag is its word, outlined and shaded.
  if (part.kind === "tag")
    return new TextRun({
      text: part.fill ? `\u00a0${part.text}\u00a0` : part.text,
      bold: true,
      size: part.size ? Math.round(part.size * 2) : undefined,
      color: part.color,
      shading: part.fill ? shade(part.fill) : undefined,
      border: part.fill ? { style: BorderStyle.SINGLE, size: 8, color: part.color, space: 0 } : undefined,
      font: part.font,
    });
  return new TextRun({
    text: part.text,
    bold: part.bold || undefined,
    italics: part.italic || undefined,
    underline: part.underline ? {} : undefined,
    size: part.size ? Math.round(part.size * 2) : undefined,
    color: part.color || undefined,
    shading: part.highlight ? shade(part.highlight) : undefined,
    font: part.font,
  });
}

// Each run of numbered items restarts at 1 (a new numbering instance).
type Numbering = { instance: number; open: boolean };
function writeParagraph(block: DocParagraph, numbering: Numbering) {
  if (!block.list || block.list.type !== "number") numbering.open = false;
  else if (!numbering.open) {
    numbering.instance += 1;
    numbering.open = true;
  }
  return new Paragraph({
    heading: block.heading ? headings[block.heading - 1] : undefined,
    alignment: block.align ? alignments[block.align] : undefined,
    spacing: block.spaceBefore ? { before: Math.round(block.spaceBefore * 20) } : undefined,
    // The same keep-together as the layout (keepsWithNext,
    // keepsLines), as Word's "keep with next" and "keep lines together".
    keepNext: keepsWithNext(block) || undefined,
    keepLines: keepsLines(block) || undefined,
    numbering: block.list
      ? {
          reference: block.list.type === "bullet" ? "flowbase-bullets" : block.list.type === "arrow" ? "flowbase-arrows" : "flowbase-numbers",
          level: Math.min(8, block.list.level),
          ...(block.list.type === "number" && { instance: numbering.instance }),
        }
      : undefined,
    children: block.content.flatMap(fallbackRuns).map(inline),
  });
}

// Characters the document's font draws poorly ("#" in Playfair
// Display) print in the fallback font, as in the preview and the PDF.
let poorGlyphs = "";
function fallbackRuns(part: DocInline): (DocInline & { font?: string })[] {
  if (part.kind !== "text" || !poorGlyphs) return [part];
  const pieces = fallbackPieces(part.text, (char) => poorGlyphs.includes(char));
  if (!pieces.some((piece) => piece.fallback)) return [part];
  return pieces.map((piece) => ({ ...part, text: piece.text, ...(piece.fallback && { font: FALLBACK_FONT }) }));
}

const noBorder = { style: BorderStyle.NONE, size: 0, color: "auto" };
// Black 1.5 pt borders (header and total rows) and light grey 1 pt ones.
const strongSide = { style: BorderStyle.SINGLE, size: 12, color: "000000" };
const lightSide = { style: BorderStyle.SINGLE, size: 8, color: "BFBFBF" };
const line = { style: BorderStyle.SINGLE, size: 4, color: "999999" };
const borders = (on: boolean) => {
  const side = on ? line : noBorder;
  return { top: side, bottom: side, left: side, right: side, insideHorizontal: side, insideVertical: side };
};
// One outline around a framed table.
const framed = ({ color, dashed }: DocFrame) => {
  const side = { style: dashed ? BorderStyle.DASHED : BorderStyle.SINGLE, size: 10, color };
  return { top: side, bottom: side, left: side, right: side, insideHorizontal: noBorder, insideVertical: noBorder };
};

// The table's grid: the widest row, counting spans and the cells covered from above.
export function gridColumns(rows: DocTable["rows"]) {
  const covered = new Map<number, number>();
  let widest = 1;
  rows.forEach((row, index) => {
    let columns = covered.get(index) ?? 0;
    for (const one of row.cells) {
      const span = one.colSpan ?? 1;
      columns += span;
      for (let below = 1; below < (one.rowSpan ?? 1); below++)
        covered.set(index + below, (covered.get(index + below) ?? 0) + span);
    }
    widest = Math.max(widest, columns);
  });
  return widest;
}

function writeTable(block: DocTable, numbering: Numbering) {
  const columns = gridColumns(block.rows);
  const shares = block.widths?.length === columns ? block.widths : Array.from({ length: columns }, () => 1);
  const totalShare = shares.reduce((sum, share) => sum + share, 0);
  const widths = shares.map((share) => Math.floor((frame.twips * share) / totalShare));
  // A structured document's tables say their borders per cell.
  const styled = block.rows.some((row) => row.cells.some((one) => one.strong || one.fill));
  let column = 0;
  let keepRow = false;
  const writeCell = (one: DocCell) => {
    const span = one.colSpan ?? 1;
    const width = widths.slice(column, column + span).reduce((sum, value) => sum + value, 0);
    column += span;
    const side = one.strong ? strongSide : lightSide;
    return new TableCell({
      columnSpan: one.colSpan && one.colSpan > 1 ? one.colSpan : undefined,
      rowSpan: one.rowSpan && one.rowSpan > 1 ? one.rowSpan : undefined,
      width: { size: width, type: WidthType.DXA },
      shading: one.fill ?? block.frame ? shade(one.fill ?? block.frame!.fill) : undefined,
      // A framed table has its outline alone.
      borders: block.frame ? undefined : !block.borders ? { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder }
        : styled ? { top: side, bottom: side, left: side, right: side } : undefined,
      // A cell needs at least one paragraph.
      children: (one.blocks.length ? one.blocks : [{ kind: "paragraph", content: [] } as DocParagraph]).map((inner) =>
        writeParagraph({
          ...(one.header ? { ...inner, content: inner.content.map((part) => (part.kind === "text" ? { ...part, bold: true } : part)) } : inner),
          ...(keepRow && { keepWithNext: true }),
        }, numbering),
      ),
    });
  };
  return new Table({
    width: { size: frame.twips, type: WidthType.DXA },
    columnWidths: widths,
    borders: block.frame ? framed(block.frame) : borders(block.borders),
    // A row never splits, and each row keeps with the next, so a
    // table that fits on a page moves to the next page whole (Word splits a
    // longer one, repeating the heading rows) and the last row keeps a row above.
    rows: block.rows.map((row, index) => {
      column = 0;
      keepRow = index < block.rows.length - 1;
      return new TableRow({
        tableHeader: row.cells.every((one) => one.header) || undefined,
        cantSplit: true,
        children: row.cells.map(writeCell),
      });
    }),
  });
}

function writeBlocks(blocks: DocBlock[]) {
  const numbering: Numbering = { instance: 0, open: false };
  return blocks.map((block) =>
    block.kind === "paragraph"
      ? writeParagraph(block, numbering)
      : block.kind === "table"
        ? writeTable(block, numbering)
        : block.kind === "rule"
          ? new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: Math.round(block.width * 8), color: block.color, space: 1 } }, children: [] })
          : new Paragraph({ children: [new PageBreak()] }),
  );
}

const listLevels = (format: "bullet" | "number" | "arrow") =>
  Array.from({ length: 9 }, (_, level) => ({
    level,
    format: format !== "number" ? LevelFormat.BULLET : [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3],
    text: format === "arrow" ? "➢" : format === "bullet" ? ["•", "◦", "▪"][level % 3] : `%${level + 1}.`,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
  }));

// The watermark, behind the text and centered on every page (an
// image in the header). Word has no picture transparency the writer can set,
// so the caller passes a picture already faded to its opacity.
function watermarkParagraph(page: DocPage) {
  const mark = page.watermark;
  if (!mark) return [];
  const maxWidth = frame.px * 0.8;
  const scale = Math.min(1, maxWidth / mark.image.width);
  return [new Paragraph({
    children: [new ImageRun({
      type: mark.image.type,
      data: mark.image.data,
      transformation: { width: Math.max(1, Math.round(mark.image.width * scale)), height: Math.max(1, Math.round(mark.image.height * scale)) },
      floating: {
        horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, align: HorizontalPositionAlign.CENTER },
        verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, align: VerticalPositionAlign.CENTER },
        behindDocument: true,
        allowOverlap: true,
      },
    } as ConstructorParameters<typeof ImageRun>[0])],
  })];
}

export function buildDocx(model: DocModel) {
  const page = model.page;
  frame = frameOf(page);
  const margin = page
    ? { top: Math.round(page.margins.top * 20), bottom: Math.round(page.margins.bottom * 20), left: Math.round(page.margins.left * 20), right: Math.round(page.margins.right * 20) }
    : { top: 1440, bottom: 1440, left: 1440, right: 1440 };
  // A header for page 1 only goes in Word's first-page header
  // (titlePage); the other pages' header keeps only the watermark.
  const firstOnly = Boolean(model.headerFirstPageOnly && model.header.length);
  const headerOf = (withBlocks: boolean) => [...(page ? watermarkParagraph(page) : []), ...(withBlocks && model.header.length ? writeBlocks(model.header) as Paragraph[] : [])];
  const header = headerOf(!firstOnly);
  const firstHeader = firstOnly ? headerOf(true) : [];
  // Word asks for each header and footer apart, so each is made anew.
  const footerOf = () => [
    ...(model.footer.length ? writeBlocks(model.footer) as Paragraph[] : []),
    ...(page?.pageNumbers ? [new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] : []),
  ];
  const footer = footerOf();
  poorGlyphs = page ? POOR_GLYPHS[page.font] ?? "" : "";
  try {
    return new Document({
      creator: currentCrmName(),
      // A structured document's font (Georgia where Playfair Display isn't installed).
      ...(page && {
        styles: {
          default: {
            document: {
              run: { font: page.font === "Playfair Display" ? { ascii: "Playfair Display", hAnsi: "Playfair Display", cs: "Georgia", eastAsia: "Georgia" } : page.font, size: Math.round(page.fontSize * 2), color: page.color },
            },
          },
        },
      }),
      numbering: {
        config: [
          { reference: "flowbase-bullets", levels: listLevels("bullet") },
          { reference: "flowbase-numbers", levels: listLevels("number") },
          { reference: "flowbase-arrows", levels: listLevels("arrow") },
        ],
      },
      sections: [{
        properties: { page: { size: { width: 12240, height: 15840 }, margin }, ...(firstOnly && { titlePage: true }) },
        headers: firstOnly
          ? { default: new Header({ children: header.length ? header : [new Paragraph({ children: [] })] }), first: new Header({ children: firstHeader }) }
          : header.length ? { default: new Header({ children: header }) } : undefined,
        footers: footer.length
          ? { default: new Footer({ children: footer }), ...(firstOnly && { first: new Footer({ children: footerOf() }) }) }
          : undefined,
        // Word needs at least one paragraph in the body.
        children: model.body.length ? writeBlocks(model.body) : [new Paragraph({ children: [] })],
      }],
    });
  } finally {
    frame = defaultFrame;
    poorGlyphs = "";
  }
}

export async function writeDocx(model: DocModel): Promise<Blob> {
  const blob = await Packer.toBlob(buildDocx(model));
  return blob.type === DOCX_MIME ? blob : new Blob([blob], { type: DOCX_MIME });
}

// Bytes, for tests and Node.
export const writeDocxBytes = async (model: DocModel) => new Uint8Array(await Packer.toBuffer(buildDocx(model)));
