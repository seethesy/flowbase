import { countersIn } from "./page-picture";
import { aborted, turn } from "./steps";

// A Word file laid out as pages in the browser (docx-preview), off the screen: its
// own pages, headers and footers, and its tab stops.

export type DocxPages = {
  pages: HTMLElement[];
  // Where the counters of its numbered lists start.
  counters: Map<string, number>;
};

const UNREADABLE = "This Word file can't be read. It may be damaged, or not be a Word file.";
const EM_SPACE = "\u2003";
// How long to wait for the file's own pictures.
const PICTURES = 15_000;

type TabStop = { position: string; leader: string; style: string };
type Part = { type?: string; className?: string; tabs?: TabStop[]; children?: Part[] };
type Parsed = {
  documentPart: { body: Part };
  parts: { rootElement?: Part }[];
  footnotesPart?: { notes: Part[] };
  endnotesPart?: { notes: Part[] };
  stylesPart?: { styles: { cssName: string; paragraphProps?: { tabs?: TabStop[] } }[] };
  settingsPart?: { settings?: { defaultTabStop?: string } };
};

let laidOut = 0;

// Lays `file` out, hands its pages to `run`, and clears them away afterwards.
export async function withDocxPages<Result>(file: Blob, signal: AbortSignal | undefined, run: (docx: DocxPages) => Promise<Result>): Promise<Result> {
  const docx = await import("docx-preview");
  signal?.throwIfAborted();
  // Class names of its own: files laid out at the same time share no styles and
  // no list numbers.
  const className = `docx-${(laidOut += 1)}`;
  const tabClass = `${className}-tab`;
  const tabsOf = new Map<string, TabStop[]>();
  const options = {
    className,
    inWrapper: false,
    breakPages: true,
    renderHeaders: true,
    renderFooters: true,
    useBase64URL: true,
    // A tab is a span around one em space; setTabStops finds them by class.
    h: (item: Parameters<typeof docx.defaultOptions.h>[0]) => {
      const node = docx.defaultOptions.h(item);
      const { tagName, children } = item as { tagName?: string; children?: unknown[] };
      if (tagName === "span" && children?.length === 1 && children[0] === EM_SPACE) (node as HTMLElement).className = tabClass;
      return node;
    },
  };
  let parsed: Parsed;
  let nodes: Node[];
  try {
    parsed = await docx.parseAsync(file, options) as Parsed;
    await turn(signal);
    tagTabbedParagraphs(parsed, `${className}-tabs-`, tabsOf);
    nodes = await docx.renderDocument(parsed, options);
  } catch {
    signal?.throwIfAborted();
    throw new Error(UNREADABLE);
  }
  for (const style of parsed.stylesPart?.styles ?? [])
    if (style.paragraphProps?.tabs) tabsOf.set(style.cssName, style.paragraphProps.tabs);

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  // Paper in every mode: the light colours, whatever the person's appearance. Text
  // with no font of its own is in Word's: the app's is a web font, which a picture
  // of the page doesn't have, so its text would be drawn wider than it is laid out.
  host.className = "theme-light";
  Object.assign(host.style, { fontFamily: '"Times New Roman", Times, serif', position: "fixed", left: "-20000px", top: "0", width: "816px", background: "#fff", pointerEvents: "none", contain: "layout" });
  document.body.appendChild(host);
  try {
    await turn(signal);
    const isPage = (node: Node): node is HTMLElement => node instanceof HTMLElement && node.matches("section");
    host.append(...nodes.filter((node) => !isPage(node)));
    const pages = nodes.filter(isPage);
    if (!pages.length) throw new Error("This Word file has no pages to show.");
    for (const page of pages) {
      await turn(signal);
      host.append(page);
      // Laid out here, one page at a time.
      page.getBoundingClientRect();
    }
    host.querySelectorAll("svg").forEach(fitDrawing);
    await picturesLoaded(host, signal);
    await setTabStops(host, tabClass, tabsOf, parsed.settingsPart?.settings?.defaultTabStop, signal);
    const styles = nodes.map((node) => (node instanceof HTMLStyleElement ? node.textContent : "")).join("\n");
    return await run({ pages, counters: new Map(countersIn(/counter-reset:([^;}]*)/.exec(styles)?.[1] ?? "", 0)) });
  } finally {
    host.remove();
  }
}

// A drawn shape is as big as what it holds (docx-preview measures it too, but only
// on a frame, and a tab in the background draws none).
function fitDrawing(svg: SVGSVGElement) {
  const shape = svg.firstElementChild;
  if (!(shape instanceof SVGGraphicsElement) || svg.parentElement?.closest("svg")) return;
  const box = shape.getBBox();
  svg.setAttribute("width", `${Math.ceil(box.x + box.width)}`);
  svg.setAttribute("height", `${Math.ceil(box.y + box.height)}`);
}

async function picturesLoaded(host: HTMLElement, signal?: AbortSignal) {
  const waiting = [...host.querySelectorAll("img")].filter((img) => img.getAttribute("src") && !img.complete);
  if (!waiting.length) return;
  let timer = 0;
  try {
    await Promise.race([
      Promise.all(waiting.map((img) => new Promise((resolve) => { img.onload = img.onerror = resolve; }))),
      new Promise((resolve) => { timer = window.setTimeout(resolve, PICTURES); }),
      aborted(signal),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Every paragraph with tab stops of its own gets a class that leads back to them;
// the others take their style's, whose class docx-preview writes.
function tagTabbedParagraphs(parsed: Parsed, prefix: string, tabsOf: Map<string, TabStop[]>) {
  const tag = (part: Part | undefined) => {
    if (!part) return;
    if (part.type === "paragraph" && part.tabs) {
      const name = `${prefix}${tabsOf.size}`;
      tabsOf.set(name, part.tabs);
      part.className = `${name} ${part.className ?? ""}`.trim();
    }
    part.children?.forEach(tag);
  };
  for (const part of [parsed.documentPart.body, ...parsed.parts.map((each) => each.rootElement), ...(parsed.footnotesPart?.notes ?? []), ...(parsed.endnotesPart?.notes ?? [])]) tag(part);
}

const CSS_POINT = 72 / 96;
const MOST_STOPS = 50;
// How many paragraphs are measured, then changed, between two turns.
const TOGETHER = 40;

// Where a tab at `left` points into a paragraph `width` points wide goes: the next
// of the paragraph's stops, else the next default one.
export function nextTabStop(tabs: TabStop[] | undefined, defaultSize: string | undefined, width: number, left: number) {
  const stops = tabs?.length
    ? tabs.map((tab) => ({ pos: parseFloat(tab.position), leader: tab.leader, style: tab.style })).sort((a, b) => a.pos - b.pos)
    : [{ pos: 0, leader: "none", style: "left" }];
  const size = parseFloat(defaultSize ?? "");
  for (let pos = stops[stops.length - 1].pos + size; size > 0 && pos < width && stops.length < MOST_STOPS; pos += size)
    stops.push({ pos, leader: "none", style: "left" });
  return stops.find((stop) => stop.style !== "clear" && stop.pos > left) ?? null;
}

// Stretches each tab to its stop. A paragraph's tabs go one after another, as each
// moves the next; all paragraphs go together, measured first and changed after, so
// the page is laid out once a round and not once a tab.
async function setTabStops(host: HTMLElement, tabClass: string, tabsOf: Map<string, TabStop[]>, defaultSize: string | undefined, signal?: AbortSignal) {
  const paragraphs = new Map<HTMLElement, HTMLElement[]>();
  for (const tab of host.querySelectorAll<HTMLElement>(`.${tabClass}`)) {
    const paragraph = tab.closest("p");
    if (paragraph) paragraphs.set(paragraph, [...(paragraphs.get(paragraph) ?? []), tab]);
  }
  const stopsOf = (paragraph: HTMLElement) => {
    const names = [...paragraph.classList];
    const own = names.find((name) => name.includes("-tabs-") && tabsOf.has(name)) ?? names.find((name) => tabsOf.has(name));
    return own && tabsOf.get(own);
  };
  let round = [...paragraphs];
  for (let index = 0; round.length; index += 1) {
    for (let from = 0; from < round.length; from += TOGETHER) {
      await turn(signal);
      const changes = round.slice(from, from + TOGETHER).map(([paragraph, tabs]) => measureTab(paragraph, tabs[index], tabs[index + 1], stopsOf(paragraph) || undefined, defaultSize));
      for (const change of changes) change?.();
    }
    round = round.filter(([, tabs]) => tabs.length > index + 1);
  }
}

// What a tab needs to reach its stop; null when there is no stop after it.
function measureTab(paragraph: HTMLElement, tab: HTMLElement, next: HTMLElement | undefined, tabs: TabStop[] | undefined, defaultSize: string | undefined): (() => void) | null {
  const box = paragraph.getBoundingClientRect();
  const margin = parseFloat(getComputedStyle(paragraph).marginLeft) || 0;
  const left = (tab.getBoundingClientRect().left - box.left - margin) * CSS_POINT;
  const stop = nextTabStop(tabs, defaultSize, box.width * CSS_POINT, left);
  if (!stop) return null;
  let width = stop.pos - left;
  if (stop.style === "right" || stop.style === "center") {
    // The text up to the next tab ends, or is centred, at the stop.
    const range = document.createRange();
    range.setStart(tab, 1);
    if (next) range.setEndBefore(next);
    else range.setEndAfter(paragraph);
    const text = range.getBoundingClientRect();
    width = stop.pos - (text.left + (stop.style === "center" ? 0.5 : 1) * text.width - (box.left - margin)) * CSS_POINT;
  }
  return () => {
    tab.textContent = "\u00a0";
    tab.style.textDecoration = "inherit";
    tab.style.wordSpacing = `${width.toFixed(0)}pt`;
    if (["dot", "middleDot"].includes(stop.leader)) tab.style.textDecoration = "underline dotted";
    else if (["hyphen", "heavy", "underscore"].includes(stop.leader)) tab.style.textDecoration = "underline";
  };
}
