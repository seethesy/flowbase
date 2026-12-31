import { pointsOf, attachedSrc, type NamedColor } from "../../../../shared/rich-text";
import { MAX_INDENT } from "../../../../shared/section-layout";

// What is pasted into a document's text, from Word, a web page or another document:
// the styles the format bar has are kept, in the values it offers, and everything
// else is dropped with its words left in place.

export type PasteColors = { text: readonly NamedColor[]; highlight: readonly NamedColor[] };

const DROPPED = "script, style, meta, link, title, iframe, object, embed, svg, video, audio, form, input, button, select, textarea, template, noscript, xml";
const KEPT = new Set(["colspan", "rowspan", "colwidth", "start", "alt", "width", "height", "data-look", "data-indent", "data-borders", "data-page-break", "data-pm-slice"]);
const DATA_PICTURE = /^data:image\/(png|jpe?g|gif|bmp);base64,/i;
const NAMES: Record<string, string> = {
  red: "#ff0000", blue: "#0000ff", green: "#008000", lime: "#00ff00", yellow: "#ffff00", orange: "#ffa500", purple: "#800080", fuchsia: "#ff00ff", magenta: "#ff00ff", pink: "#ffc0cb",
  aqua: "#00ffff", cyan: "#00ffff", teal: "#008080", navy: "#000080", maroon: "#800000", olive: "#808000", silver: "#c0c0c0", lightgrey: "#d3d3d3", lightgray: "#d3d3d3",
};

type Rgb = [number, number, number];
function rgbOf(value: string): Rgb | null {
  const color = NAMES[value.trim().toLowerCase()] ?? value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((one) => one + one).join("") : hex;
    return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16)) as Rgb;
  }
  const parts = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(color);
  return parts && parts[4] !== "0" ? [Number(parts[1]), Number(parts[2]), Number(parts[3])] : null;
}
// The color of the bar that is nearest to one that was pasted; a black, a white or a
// gray is what text has anyway.
export function nearestColor(value: string, colors: readonly NamedColor[], strength: number): string | null {
  const rgb = rgbOf(value);
  if (!rgb || Math.max(...rgb) - Math.min(...rgb) < strength) return null;
  const far = (hex: string) => rgbOf(hex)!.reduce((sum, one, at) => sum + (one - rgb[at]) ** 2, 0);
  return colors.reduce<string | null>((best, { hex }) => (best === null || far(hex) < far(best) ? hex : best), null);
}

const LENGTH = /^(-?[\d.]+)(pt|px|in|cm)$/;
const PER_POINT = { pt: 1, px: 0.75, in: 72, cm: 28.35 };
const pointsOfLength = (value: string) => { const match = LENGTH.exec(value); return match ? Number(match[1]) * PER_POINT[match[2] as keyof typeof PER_POINT] : 0; };
const isLine = (element: Element) => /^(P|H[1-6]|DIV)$/.test(element.tagName);

function clean(element: HTMLElement, colors: PasteColors) {
  const { style } = element;
  const kept: [string, string][] = [];
  const color = nearestColor(style.color || element.getAttribute("color") || "", colors.text, 60);
  if (color) kept.push(["color", color]);
  const highlight = isLine(element) || /^(TD|TH|TR|TABLE|BODY)$/.test(element.tagName) ? null : nearestColor(style.backgroundColor, colors.highlight, 25);
  if (highlight) kept.push(["background-color", highlight]);
  const points = pointsOf(style.fontSize);
  if (points) kept.push(["font-size", `${points}pt`]);
  const align = style.textAlign || element.getAttribute("align") || "";
  if (isLine(element) && ["center", "right", "justify"].includes(align)) kept.push(["text-align", align]);
  if (style.fontWeight) kept.push(["font-weight", style.fontWeight]);
  if (style.fontStyle === "italic") kept.push(["font-style", "italic"]);
  const drawn = `${style.textDecoration} ${style.textDecorationLine}`;
  const lines = ["underline", "line-through"].filter((one) => drawn.includes(one));
  if (lines.length) kept.push(["text-decoration", lines.join(" ")]);
  const indent = Math.min(MAX_INDENT, Math.round(pointsOfLength(style.marginLeft) / 36));
  if (isLine(element) && indent > 0 && !element.dataset.indent) element.dataset.indent = String(indent);
  const attachment = element.dataset.attachment;
  if (element.tagName === "IMG") {
    const src = attachment ? attachedSrc(attachment) : element.getAttribute("src") ?? "";
    if (!attachment && !DATA_PICTURE.test(src)) return void element.remove();
    element.setAttribute("src", src);
  }
  for (const { name } of [...element.attributes]) if (!KEPT.has(name) && !(name === "src" && element.tagName === "IMG")) element.removeAttribute(name);
  // Written as text: set through the style, a color would come back in another form
  // than the palette's.
  if (kept.length) element.setAttribute("style", kept.map(([name, value]) => `${name}:${value}`).join(";"));
}

// Word writes a list as paragraphs that say their level and carry their own mark.
const WORD_LIST = /mso-list:\s*l\d+\s+level(\d)/i;
function wordLists(root: HTMLElement) {
  let open: { list: HTMLElement; level: number }[] = [];
  let last: Element | null = null;
  for (const line of root.querySelectorAll<HTMLElement>("p[style*='mso-list'], h1[style*='mso-list'], h2[style*='mso-list'], h3[style*='mso-list']")) {
    const level = Number(WORD_LIST.exec(line.getAttribute("style") ?? "")?.[1]);
    if (!level) continue;
    const mark = line.querySelector("[style*='mso-list:Ignore'], [style*='mso-list: Ignore']");
    const type = /^\s*[\da-z]{1,4}[.)]/i.test(mark?.textContent ?? "") ? "ol" : "ul";
    mark?.remove();
    // Another list starts where something else stood between.
    if (line.previousElementSibling !== last) open = [];
    while (open.length && open.at(-1)!.level > level) open.pop();
    if (open.at(-1)?.level === level && open.at(-1)!.list.tagName.toLowerCase() !== type) open.pop();
    if (open.at(-1)?.level !== level) {
      const list = root.ownerDocument.createElement(type);
      const inside = open.at(-1)?.list.lastElementChild;
      if (inside) inside.append(list);
      else line.before(list);
      open.push({ list, level });
    }
    const item = root.ownerDocument.createElement("li");
    const words = root.ownerDocument.createElement("p");
    words.append(...line.childNodes);
    item.append(words);
    open.at(-1)!.list.append(item);
    last = open[0].list;
    line.remove();
  }
}

export function cleanPastedHtml(html: string, colors: PasteColors): string {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  for (const element of body.querySelectorAll(DROPPED)) element.remove();
  wordLists(body);
  // A heading is a line in the document's own heading style.
  for (const heading of body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")) {
    const line = body.ownerDocument.createElement("p");
    line.dataset.look = heading.tagName <= "H2" ? "heading" : "subheading";
    line.style.textAlign = heading.style.textAlign;
    line.append(...heading.childNodes);
    heading.replaceWith(line);
  }
  for (const element of body.querySelectorAll<HTMLElement>("*")) clean(element, colors);
  return body.innerHTML;
}
