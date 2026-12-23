import { strToU8, zipSync } from "fflate";

// A proposal in the shape of the team's template, written as raw
// Word XML with invented values only (ADR-27; the real template stays in
// Flowbase-Data): a logo in the header, a title, a menu table, a pricing table
// with merged cells and borders, totals, bulleted and numbered lists, run styles
// (bold, italic, underline, size, colour), centred text, a page break and footer
// text. `withTextBox` adds a text box and two-column section, which the editor
// can't represent (it opens with a warning).

// A 2×1 PNG.
export const LOGO_PNG = Uint8Array.from(atob(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGNgYPj/n4GBgQEAEwQB/1pp6KMAAAAASUVORK5CYII=",
), (c) => c.charCodeAt(0));

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const run = (value: string, rPr = "") => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(value)}</w:t></w:r>`;
const p = (body: string, pPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${body}</w:p>`;
const cell = (value: string, tcPr = "") => `<w:tc>${tcPr ? `<w:tcPr>${tcPr}</w:tcPr>` : ""}${p(run(value))}</w:tc>`;
const borders = `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`).join("")}</w:tblBorders>`;
const tbl = (rows: string[], bordered = true) => `<w:tbl><w:tblPr>${bordered ? borders : ""}</w:tblPr>${rows.map((row) => `<w:tr>${row}</w:tr>`).join("")}</w:tbl>`;
const list = (value: string, numId: number) => p(run(value), `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>`);
const image = (rId: string, cx: number, cy: number) =>
  // A picture as Word writes one, shape properties included.
  `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Logo" descr="Company logo"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';

export const TEMPLATE_PRICE = "$4,250.00";
export const TEMPLATE_MENU_LINE = "Herb-crusted sample chicken";

const STYLES = [["Title", "Title"], ["Heading1", "heading 1"], ["Heading2", "heading 2"]].map(([id, name]) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/></w:style>`).join("");

// The Word file around a body: a logo in the header, a footer, a bulleted (1) and a
// numbered (2) list.
function packaged(body: string, decimal = '<w:numFmt w:val="decimal"/>') {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}</w:body></w:document>`;
  const header = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ${NS}>${p(image("rIdLogo", 1905000, 952500) + run(" Sample Catering Co.", "<w:b/>"))}</w:hdr>`;
  const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ${NS}>${p(run("sample-catering.example · 555-0100"), '<w:jc w:val="center"/>')}</w:ftr>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NS}>${STYLES}</w:styles>`;
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0">${decimal}</w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
  const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  const rels = (inner: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
    "_rels/.rels": strToU8(rels(rel("rId1", "officeDocument", "word/document.xml"))),
    "word/document.xml": strToU8(document),
    "word/_rels/document.xml.rels": strToU8(rels(rel("rIdHeader", "header", "header1.xml") + rel("rIdFooter", "footer", "footer1.xml") + rel("rIdStyles", "styles", "styles.xml") + rel("rIdNumbering", "numbering", "numbering.xml"))),
    "word/header1.xml": strToU8(header),
    "word/_rels/header1.xml.rels": strToU8(rels(rel("rIdLogo", "image", "media/logo.png"))),
    "word/footer1.xml": strToU8(footer),
    "word/styles.xml": strToU8(styles),
    "word/numbering.xml": strToU8(numbering),
    "word/media/logo.png": LOGO_PNG,
  });
}

export function syntheticProposalTemplate(options: { withTextBox?: boolean } = {}) {
  const body = [
    p(run("Proposal for Sample Harbor Gala"), '<w:pStyle w:val="Title"/><w:jc w:val="center"/>'),
    p(run("Prepared for ") + run("Testwood Family", "<w:b/>") + run(" on ") + run("05/08/2027", "<w:i/>")),
    p(run("Menu"), '<w:pStyle w:val="Heading1"/>'),
    tbl([
      cell("Course", "") + cell("Dish"),
      cell("Starter") + cell("Mock crostini tray"),
      cell("Main") + cell(TEMPLATE_MENU_LINE),
      cell("Dessert") + cell("Sample berry tart"),
    ]),
    p(run("Includes", "<w:u w:val=\"single\"/>")),
    list("Setup and breakdown", 1),
    list("Two servers", 1),
    list("Confirm guest count", 2),
    list("Sign and return", 2),
    p(run("Pricing"), '<w:pStyle w:val="Heading1"/>'),
    tbl([
      cell("Item") + cell("Qty") + cell("Price"),
      cell("Food and service", '<w:vMerge w:val="restart"/>') + cell("64") + cell("$3,200.00"),
      cell("", "<w:vMerge/>") + cell("1") + cell("$650.00"),
      cell("Rentals") + cell("1") + cell("$400.00"),
      cell("Total", '<w:gridSpan w:val="2"/>') + cell(TEMPLATE_PRICE),
    ]),
    p(run("Total due: ") + run(TEMPLATE_PRICE, '<w:b/><w:sz w:val="28"/><w:color w:val="1F4E79"/>'), '<w:jc w:val="right"/>'),
    p(`<w:r><w:br w:type="page"/></w:r>`),
    p(run("Terms"), '<w:pStyle w:val="Heading2"/>'),
    p(run("A sample deposit holds the date.")),
    ...(options.withTextBox
      ? [p(`<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:extent cx="952500" cy="476250"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:txbx><w:txbxContent>${p(run("Boxed sample note"))}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback/></mc:AlternateContent></w:r>`)]
      : []),
  ].join("");
  const sectPr = `<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/>${options.withTextBox ? '<w:cols w:num="2"/>' : ""}</w:sectPr>`;
  return packaged(body + sectPr);
}

export const LONG_PROPOSAL_PAGES = 3;
export const LONG_PROPOSAL_LAST_LINE = "Signed for the sample client";
const DISHES = ["Mock crostini", "Sample chicken", "Invented salad", "Test potatoes", "Berry tart", "Example bread"];

// Three full Letter pages written the way Word writes a much edited file: every
// line in many short runs, prices at a right tab stop with a dotted leader, a list
// numbered on from page to page, a table on each page.
export function syntheticLongProposal() {
  const lines = (page: number) => Array.from({ length: 22 }, (_, line) => {
    const dish = DISHES[(page + line) % DISHES.length];
    const words = `${dish} for the sample table, served by the invented team`.split(" ");
    return p(
      words.map((word, index) => run(`${word}${index < words.length - 1 ? " " : ""}`, `<w:sz w:val="${line % 2 ? 20 : 22}"/>${index === 0 ? "<w:b/>" : ""}${index === 3 ? "<w:i/>" : ""}`)).join("")
        + "<w:r><w:tab/></w:r>" + run(`$${page}${String(line).padStart(2, "0")}.00`),
      '<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9000"/></w:tabs>',
    );
  }).join("");
  const page = (number: number) => [
    p(run(`Sample proposal, part ${number}`), '<w:pStyle w:val="Heading1"/>'),
    lines(number),
    list(`Confirm part ${number}`, 2),
    list(`Return part ${number}`, 2),
    tbl(DISHES.slice(0, 4).map((dish, row) => cell(dish) + cell(String(10 * number + row)) + cell(`$${number}${row}0.00`))),
  ].join("");
  const next = p('<w:r><w:br w:type="page"/></w:r>');
  return packaged(
    `${[1, 2, 3].map(page).join(next)}${p(run(LONG_PROPOSAL_LAST_LINE))}<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`,
    '<w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/>',
  );
}
