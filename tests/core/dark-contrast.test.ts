import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, MIN_CONTRAST } from "../../shared/contrast";
import { DARK_SURFACE, DARK_TEXT } from "../../shared/dark-colors";
import { listSections } from "../../src/features/settings/lists/list-registry";

// Text and status colours in Dark meet WCAG AA (4.5:1) on the
// page, on cards and on their own fills. Read from tokens.css, so a new or
// changed Dark value is checked without a browser.
const css = readFileSync("src/styles/tokens.css", "utf8");
const [lightCss, darkCss] = css.split('@media screen {\n  :root[data-theme="dark"]');
const values = (block: string) => new Map([...block.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map((match) => [match[1], match[2].trim()]));
const light = values(lightCss);
const dark = new Map([...light, ...values(darkCss)]);

// A token's colour as #rrggbb, or null when it isn't one opaque colour.
function hex(name: string, map = dark): string | null {
  const value = map.get(name);
  if (!value) throw new Error(`No ${name} in tokens.css`);
  const short = value.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}
const ratio = (text: string, on: string) => contrastRatio(hex(text)!, hex(on)!);

const pageTexts = ["--text", "--muted", "--field-label", "--field-value", "--table-head-text", "--primary-text",
  "--primary-text-strong", "--editor-text", "--success", "--warning", "--error", "--info"];
const pages = ["--background", "--surface", "--soft", "--surface-2", "--table-head-bg", "--table-row-hover"];

describe("Dark palette", () => {
  it("is screen only, so printing is on paper, and paper takes the light values", () => {
    expect(darkCss).toBeDefined();
    expect(lightCss.trimStart().startsWith(":root,")).toBe(true);
    expect(lightCss).toMatch(/^\.theme-light \{/m);
    const darkOnly = values(darkCss);
    for (const name of darkOnly.keys()) expect(name.startsWith("--paper") || name.startsWith("--pdf-") || name.startsWith("--picker-"), name).toBe(false);
  });

  it("gives every colour the page, cards and text use a Dark value", () => {
    const darkOnly = values(darkCss);
    for (const name of [...pageTexts, ...pages, "--border", "--border-dark", "--hairline"].filter((name) => name !== "--hairline"))
      expect(darkOnly.has(name), name).toBe(true);
    expect(hex("--surface")).toBe(DARK_SURFACE);
    expect(hex("--text")).toBe(DARK_TEXT);
  });

  it("keeps text and status colours at 4.5:1 or more on the page and on cards", () => {
    const low = pageTexts.flatMap((text) => pages.filter((on) => ratio(text, on) < MIN_CONTRAST).map((on) => `${text} on ${on}: ${ratio(text, on).toFixed(2)}`));
    expect(low).toEqual([]);
  });

  it("keeps status text readable on its own tone", () => {
    const tones = [["--success", "--tone-success-bg"], ["--warning", "--tone-warning-bg"], ["--error", "--tone-error-bg"],
      ["--info", "--tone-info-bg"], ["--tone-neutral-fg", "--tone-neutral-bg"], ["--error", "--danger-bg"], ["--error", "--error-message-bg"],
      ["--warning", "--warning-bg"], ["--text", "--warning-panel-bg"]];
    const low = tones.filter(([text, on]) => ratio(text, on) < MIN_CONTRAST).map(([text, on]) => `${text} on ${on}: ${ratio(text, on).toFixed(2)}`);
    expect(low).toEqual([]);
  });

  it("keeps every pill, chip and badge's words readable on its own fill", () => {
    const pairs = [...dark.keys()].flatMap((name) => {
      const base = name.match(/^(--.+)-(fg|text)$/)?.[1];
      return base && dark.has(`${base}-bg`) ? [[name, `${base}-bg`]] : [];
    }).filter(([text, on]) => hex(text) && hex(on));
    expect(pairs.length).toBeGreaterThan(40);
    const low = pairs.filter(([text, on]) => ratio(text, on) < MIN_CONTRAST).map(([text, on]) => `${text} on ${on}: ${ratio(text, on).toFixed(2)}`);
    expect(low).toEqual([]);
  });

  it("keeps the Lists picker's section chips readable, in Light and Dark", () => {
    const low = [light, dark].flatMap((mode) => listSections
      .map(({ name, text, fill }) => ({ name, ratio: contrastRatio(hex(text, mode)!, hex(fill, mode)!) }))
      .filter(({ ratio }) => ratio < MIN_CONTRAST));
    expect(low).toEqual([]);
    // Each section has a colour of its own.
    for (const mode of [light, dark]) expect(new Set(listSections.map(({ fill }) => hex(fill, mode))).size).toBe(listSections.length);
  });

  it("keeps white words readable on the solid fills (buttons, Closed, banners)", () => {
    const fills = ["--primary", "--primary-hover", "--danger-fill", "--warning-fill", "--editor", "--status-closed-bg", "--status-lost-bg"];
    const low = fills.filter((fill) => ratio("--on-fill", fill) < MIN_CONTRAST).map((fill) => `--on-fill on ${fill}: ${ratio("--on-fill", fill).toFixed(2)}`);
    expect(low).toEqual([]);
  });

  it("gives each chart colour its own Light and Dark value, at least 3:1 on a card", () => {
    const series = ["--chart-1", "--chart-2", "--chart-3", "--chart-other"];
    const darkOnly = values(darkCss);
    expect(series.slice(0, 3).map((name) => light.get(name))).toEqual(["#2a8f62", "#3f6fb5", "#c07a1c"]);
    expect(series.slice(0, 3).map((name) => darkOnly.get(name))).toEqual(["#3aa776", "#6491dd", "#cf8e33"]);
    for (const [mode, map] of [["Light", light], ["Dark", dark]] as const)
      for (const name of series) expect(contrastRatio(hex(name, map)!, hex("--surface", map)!), `${name} in ${mode}`).toBeGreaterThanOrEqual(3);
  });

  it("keeps the brand green the same fill in both modes", () => {
    expect(hex("--primary")).toBe(hex("--primary", light));
  });
});
