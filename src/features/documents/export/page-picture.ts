// A laid-out page as SVG markup the browser can draw as a picture. The picture is a
// document of its own, without this page's stylesheets, so every element takes the
// style it has here with it. A long page is kept as pieces (its paragraphs and
// tables), and a cut of it holds only the pieces that reach into the cut.

const HTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";

type Count = { counter: string; value: number; adds: boolean };
type Piece = { top: number; bottom: number; markup: string[]; counts: Count[] };
export type PagePicture = { width: number; lang: string; styles: string; pieces: Piece[]; counters: Counters };
// Where each counter of the numbered lists stands.
type Counters = ReadonlyMap<string, number>;

// What an element's look is made of. Everything else is at its starting value, or
// already in the sizes below.
const PROPERTIES = [
  "display", "position", "top", "right", "bottom", "left", "float", "clear", "box-sizing", "z-index", "visibility", "opacity", "overflow-x", "overflow-y", "clip-path", "object-fit", "object-position",
  "margin-top", "margin-right", "margin-bottom", "margin-left", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border-collapse", "border-spacing", "empty-cells", "table-layout", "caption-side", "vertical-align",
  "border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius", "box-shadow",
  "background-color", "background-image", "background-position", "background-size", "background-repeat",
  "color", "font-family", "font-size", "font-weight", "font-style", "font-stretch", "font-variant", "font-kerning", "line-height", "letter-spacing", "word-spacing",
  "text-align", "text-align-last", "text-indent", "text-transform", "text-shadow", "text-underline-position", "text-underline-offset", "text-wrap-style", "white-space", "word-break", "overflow-wrap", "hyphens", "tab-size", "writing-mode", "direction", "unicode-bidi",
  "list-style-type", "list-style-position", "list-style-image", "quotes", "counter-reset", "counter-increment", "counter-set",
  "flex-direction", "flex-wrap", "flex-grow", "flex-shrink", "flex-basis", "align-items", "align-self", "justify-content", "order", "row-gap", "column-gap", "column-count", "column-width", "column-fill",
  "fill",
];
// Said only of an element that has them: their colours follow the text's.
const DETAILS: [when: string, unless: string, properties: string[]][] = [
  ...["top", "right", "bottom", "left"].map((side): [string, string, string[]] => [`border-${side}-style`, "none", [`border-${side}-style`, `border-${side}-width`, `border-${side}-color`]]),
  ["outline-style", "none", ["outline-style", "outline-width", "outline-color", "outline-offset"]],
  ["column-rule-style", "none", ["column-rule-style", "column-rule-width", "column-rule-color"]],
  ["text-decoration-line", "none", ["text-decoration-line", "text-decoration-style", "text-decoration-color", "text-decoration-thickness"]],
  ["transform", "none", ["transform", "transform-origin"]],
];

const TEXT_SCALE = 0.998;

const NAMED: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
// Characters XML can't hold would leave the whole page undrawn.
// eslint-disable-next-line no-control-regex -- the characters to drop are control characters
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;
const escaped = (text: string) => text.replace(/\p{Cs}/gu, "\ufffd").replace(FORBIDDEN, "").replace(/[&<>"]/g, (character) => NAMED[character]);

// Markup is kept ready for a data: address; pictures, already in base64, go in as
// they are.
const encoded = (markup: string) => encodeURIComponent(markup);

const pixels = (value: string) => (value.endsWith("px") ? parseFloat(value) : NaN);
const px = (value: number) => `${Math.round(value * 1000) / 1000}px`;

// CSS's "list 2 other 1" as pairs; a counter named alone has `usual`.
export function countersIn(value: string, usual: number): [string, number][] {
  const found: [string, number][] = [];
  for (const word of value.split(/\s+/).filter((each) => each && each !== "none")) {
    if (/^[+-]?\d+$/.test(word) && found.length) found[found.length - 1][1] = Number(word);
    else if (word !== "NaN") found.push([word, usual]);
  }
  return found;
}

const countOn = (counted: Map<string, number>, { counter, value, adds }: Count) =>
  counted.set(counter, value + (adds ? counted.get(counter) ?? 0 : 0));

// Where the counters stand after a page: where the next one starts.
export function countersAfter({ pieces, counters }: PagePicture): Counters {
  const counted = new Map(counters);
  for (const { counts } of pieces) for (const count of counts) countOn(counted, count);
  return counted;
}

// Reads the page and yields after every element, so it can be done in steps.
// `pictures` gives an <img> a smaller picture than its own.
export function* pictureOf(page: HTMLElement, counters: Counters, pictures: Map<Element, string>): Generator<void, PagePicture> {
  const plain = document.createElement("div");
  plain.style.setProperty("all", "initial");
  page.after(plain);
  const unset = getComputedStyle(plain);
  const initial = new Map(PROPERTIES.map((property) => [property, unset.getPropertyValue(property)]));
  plain.remove();

  const classes = new Map<string, string>();
  const rules: string[] = [];
  const origin = page.getBoundingClientRect();
  let piece: Piece;
  let corner = { left: 0, top: 0 };

  const declarations = (style: CSSStyleDeclaration, text: boolean) => {
    const said: string[] = [];
    for (const property of PROPERTIES) {
      const value = style.getPropertyValue(property);
      // Text a hair smaller than it is laid out, so that no line of a fixed width
      // wraps for a fraction of a pixel, and what is at a tab stop stays there.
      if (property === "font-size" && text && value) said.push(`font-size:${px(parseFloat(value) * TEXT_SCALE)}`);
      // The colour is always said: what it starts from depends on the person's mode.
      else if (value && (property === "color" || value !== initial.get(property))) said.push(`${property}:${value}`);
    }
    for (const [when, unless, properties] of DETAILS) {
      const value = style.getPropertyValue(when);
      if (value && value !== unless) said.push(...properties.map((property) => `${property}:${style.getPropertyValue(property)}`));
    }
    return said.join(";");
  };
  const classFor = (style: string, before: string, after: string) => {
    const key = `${style}|${before}|${after}`;
    let name = classes.get(key);
    if (!name) {
      name = `s${classes.size}`;
      classes.set(key, name);
      rules.push(`.${name}{${style}}`);
      if (before) rules.push(`.${name}::before{${before}}`);
      if (after) rules.push(`.${name}::after{${after}}`);
    }
    return name;
  };
  const count = (style: CSSStyleDeclaration) => {
    const add = (value: string, usual: number, adds: boolean) => {
      if (value && value !== "none") for (const [counter, by] of countersIn(value, usual)) piece.counts.push({ counter, value: by, adds });
    };
    add(style.getPropertyValue("counter-reset"), 0, false);
    add(style.getPropertyValue("counter-increment"), 1, true);
    add(style.getPropertyValue("counter-set"), 0, false);
  };
  // `content` of a ::before or ::after, with its look; empty when it has none.
  const generated = (element: Element, which: "::before" | "::after") => {
    const style = getComputedStyle(element, which);
    const content = style.getPropertyValue("content");
    if (!content || content === "none" || content === "normal") return null;
    const size = style.getPropertyValue("display") === "inline" ? "" : `width:${style.getPropertyValue("width")};height:${style.getPropertyValue("height")};`;
    return { style, css: `content:${content};${size}${declarations(style, false)}` };
  };
  const attributes = (element: Element, kept: (name: string) => boolean) => {
    for (const { localName, value } of element.attributes)
      if (kept(localName)) piece.markup.push(encoded(` ${localName}="`), value.startsWith("data:") ? value : encoded(escaped(value)), encoded('"'));
  };

  // `held`: something in this piece is already what a box put at a place of its own
  // (a text box) is placed from.
  function* children(element: Element, within: string, held: boolean): Generator<void> {
    for (const child of element.childNodes) {
      if (child instanceof Text) piece.markup.push(encoded(escaped(child.data)));
      else if (child instanceof Element) yield* write(child, within, held);
    }
  }
  // `box` puts a piece at its place on the page; the rest flows inside it.
  function* write(element: Element, within: string, held: boolean, box = ""): Generator<void> {
    const space = element.namespaceURI ?? HTML;
    const tag = element.localName;
    if (tag === "style" || tag === "script") return;
    const named = space === within ? "" : ` xmlns="${space}"`;
    // Shapes and formulas say how they look in their own attributes.
    if (space !== HTML && !(tag === "svg" && within === HTML)) {
      piece.markup.push(encoded(`<${tag}${named}`));
      attributes(element, (name) => !/^(class|id|xmlns|on.*)$/.test(name));
      piece.markup.push(encoded(">"));
      yield* children(element, space, true);
      piece.markup.push(encoded(`</${tag}>`));
      return;
    }
    if (tag === "br") {
      piece.markup.push(encoded("<br/>"));
      return;
    }
    const style = getComputedStyle(element);
    const display = style.getPropertyValue("display");
    if (display === "none") return;
    count(style);
    const before = generated(element, "::before");
    if (before) count(before.style);
    const inline = display === "inline" && tag !== "img" && tag !== "svg";
    const positioned = style.getPropertyValue("position");
    // Placed from the page here, but from its piece in the picture.
    const moved = held || box || positioned !== "absolute" ? ""
      : `left:${px(pixels(style.getPropertyValue("left")) - corner.left)};top:${px(pixels(style.getPropertyValue("top")) - corner.top)};right:auto;bottom:auto;`;
    const size = moved + (inline ? "" : `width:${style.getPropertyValue("width")};height:${style.getPropertyValue("height")};`);
    const after = generated(element, "::after");
    const name = classFor(declarations(style, true), before?.css ?? "", after?.css ?? "");
    piece.markup.push(encoded(`<${tag}${named} class="${name}"${size || box ? ` style="${escaped(size + box)}"` : ""}`));
    if (tag === "svg") attributes(element, (each) => !/^(class|id|style|xmlns|width|height|on.*)$/.test(each));
    else attributes(element, (each) => /^(colspan|rowspan|start|value|reversed|lang|dir)$/.test(each));
    const picture = tag === "img" ? pictures.get(element) ?? element.getAttribute("src") ?? "" : "";
    if (picture) piece.markup.push(encoded(' src="'), picture.startsWith("data:") ? picture : encoded(escaped(picture)), encoded('"'));
    // What hangs out of its piece still belongs to it.
    if (tag === "img" || tag === "svg" || positioned !== "static") reach(element);
    if (tag === "img") piece.markup.push(encoded("/>"));
    else {
      piece.markup.push(encoded(">"));
      yield* children(element, space, held || positioned !== "static");
      piece.markup.push(encoded(`</${tag}>`));
    }
    if (after) count(after.style);
    yield;
  }
  const reach = (element: Element) => {
    const box = element.getBoundingClientRect();
    piece.top = Math.min(piece.top, box.top - origin.top);
    piece.bottom = Math.max(piece.bottom, box.bottom - origin.top);
  };
  const place = (element: Element, layer: string) => {
    const box = element.getBoundingClientRect();
    return `position:absolute;margin:0;float:none;right:auto;bottom:auto;left:${px(box.left - origin.left)};top:${px(box.top - origin.top)}${layer && layer !== "auto" ? `;z-index:${layer}` : ""}`;
  };

  // How far the inside of a piece is from what its own boxes are placed from here.
  const cornerOf = (element: Element) => {
    let from = element.parentElement ?? page;
    while (from !== page && getComputedStyle(from).getPropertyValue("position") === "static") from = from.parentElement ?? page;
    const [inner, outer] = [element.getBoundingClientRect(), from.getBoundingClientRect()];
    return { left: inner.left + element.clientLeft - outer.left - from.clientLeft, top: inner.top + element.clientTop - outer.top - from.clientTop };
  };

  const pieces: Piece[] = [];
  const start = () => {
    piece = { top: Infinity, bottom: -Infinity, markup: [], counts: [] };
    pieces.push(piece);
  };
  function* add(element: Element, layer: string): Generator<void> {
    start();
    reach(element);
    corner = cornerOf(element);
    yield* write(element, HTML, false, place(element, layer));
  }
  // The sheet itself, empty: its paper and borders.
  start();
  reach(page);
  const sheet = getComputedStyle(page);
  count(sheet);
  piece!.markup.push(encoded(`<div class="${classFor(declarations(sheet, true), "", "")}" style="width:${sheet.width};height:${sheet.height};${place(page, "")}"></div>`));
  yield;
  for (const part of page.children) {
    if (part.localName === "style") continue;
    const style = getComputedStyle(part);
    const layer = style.getPropertyValue("z-index");
    if (!separable(part, style)) yield* add(part, layer);
    else for (const block of part.children) yield* add(block, layer);
  }
  return {
    width: page.scrollWidth || origin.width,
    lang: page.closest("[lang]")?.getAttribute("lang") ?? "",
    styles: encoded(escaped(rules.join(""))),
    pieces,
    counters,
  };
}

// Whether a part's blocks can each be put at their own place: plain paragraphs and
// tables under each other, nothing floating past the next one, no columns, and no
// numbers the browser gives list items by itself, which would start again.
function separable(part: Element, style: CSSStyleDeclaration) {
  if (part.localName !== "article" || !part.children.length) return false;
  const none = (property: string) => ["", "auto", "none", "normal"].includes(style.getPropertyValue(property));
  if (!none("column-count") || !none("column-width") || !none("transform") || !["block", "flow-root"].includes(style.getPropertyValue("display"))) return false;
  if ([...part.childNodes].some((node) => node instanceof Text && node.data.trim())) return false;
  return [...part.children].every((block) => {
    const { float, display, listStyleType } = getComputedStyle(block);
    return ["p", "table"].includes(block.localName) && float !== "left" && float !== "right" && (display !== "list-item" || listStyleType === "none")
      && ![...block.querySelectorAll<HTMLElement>("[style*=float]")].some((inner) => inner.style.cssFloat !== "none");
  });
}

// The page from `from` to `to` (CSS pixels down it) as the address of a picture.
export function pictureAddress({ width, lang, styles, pieces, counters }: PagePicture, from: number, to: number): string {
  const height = to - from;
  // Lists go on counting past the blocks left out: from the start for those before
  // the first one shown, by a mark in between for the others.
  const counted = new Map(counters);
  const said = (names: Iterable<string>) => [...names].map((name) => `${name} ${counted.get(name)}`).join(" ");
  let start: string | null = null;
  let missed = new Set<string>();
  const shown: string[] = [];
  pieces.forEach((piece, index) => {
    const here = piece.top < to && piece.bottom > from;
    // The sheet, always first, counts nothing.
    if (here && index) {
      if (start === null) start = said(counted.keys());
      else if (missed.size) shown.push(encoded(`<i class="" style="counter-set:${escaped(said(missed))}"></i>`));
      missed = new Set();
    }
    if (here) for (const part of piece.markup) shown.push(part);
    for (const count of piece.counts) {
      countOn(counted, count);
      if (!here) missed.add(count.counter);
    }
  });
  return `data:image/svg+xml;charset=utf-8,${[
    encoded(`<svg xmlns="${SVG}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>[class],[class]::before,[class]::after{all:initial}`),
    styles,
    encoded(`</style><foreignObject x="0" y="0" width="${width}" height="${height}"><div xmlns="${HTML}" lang="${escaped(lang)}" style="position:relative;z-index:0;top:${px(-from)};width:${px(width)};height:${px(to)}${start ? `;counter-reset:${escaped(start)}` : ""}">`),
    ...shown,
    encoded("</div></foreignObject></svg>"),
  ].join("")}`;
}

// How wide an <img> is shown, whatever it is cut or turned to.
export function shownSize(img: HTMLImageElement) {
  const box = img.getBoundingClientRect();
  const style = getComputedStyle(img);
  return { width: Math.max(box.width, pixels(style.width) || 0), height: Math.max(box.height, pixels(style.height) || 0) };
}
