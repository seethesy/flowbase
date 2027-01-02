import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, MIN_CONTRAST } from "../../shared/contrast";
import { DARK_SURFACE, DARK_TEXT } from "../../shared/dark-colors";
import { readinessKindTones } from "../../src/features/common/readiness-kind";
import { defaultsCardIcons } from "../../src/features/settings/tabs/defaults";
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
const pages = ["--background", "--surface", "--soft", "--surface-2", "--surface-muted", "--table-head-bg", "--table-row-hover",
  "--menu-item-hover", "--row-selected-bg"];

// Dark's page is neutral graphite and its sidebar a deep green; record links
// and skill chips are grey, and only the main button and the sidebar are green.
const palette: Record<string, string> = {
  "--background": "#101214", "--surface": "#1a1d20", "--surface-2": "#1f2326", "--surface-muted": "#22262a", "--soft": "#24292e",
  "--sidebar": "#113127", "--sidebar-text": "#c6d8ce", "--sidebar-text-soft": "#b5cbbf", "--sidebar-text-strong": "#f1f6f3",
  "--sidebar-hover": "#1a4435", "--sidebar-divider": "#2a5746", "--sidebar-label": "#a3c2b3",
  "--border": "#30363c", "--border-dark": "#5f6871", "--text": "#e6e9ec", "--muted": "#a4adb6",
  "--field-label": "#9ba5ae", "--field-value": "#e6e9ec",
  "--primary": "#2f7d5d", "--primary-hover": "#256349", "--primary-text": "#7ccfa3",
  "--record-bubble-bg": "#262b31", "--record-bubble-bg-hover": "#2d343b", "--record-bubble-border": "#414a54", "--record-bubble-fg": "#dbe2ea",
  "--skill-chip-bg": "#262b31", "--skill-chip-border": "#414a54", "--skill-chip-fg": "#dbe2ea",
  "--table-head-bg": "#20252a", "--table-head-text": "#b4bdc6", "--table-divider": "#282d32", "--table-row-hover": "#1f2428",
  "--title-rule": "#343b42", "--header-glass": "rgb(26 29 32 / 82%)", "--menu-item-hover": "#252a2f", "--row-selected-bg": "#262c33",
  "--panel-divider": "#30363c",
  "--lead-source-plain-bg": "#262a2e", "--lead-source-plain-border": "#3a4047", "--lead-source-plain-fg": "#c3cad1",
  "--placeholder-text": "#aab3bc", "--empty-icon-bg": "#22272c", "--app-footer-fg": "#a4adb6",
};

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

  it.each([
    { name: "Company Settings' Defaults icons", tones: Object.values(defaultsCardIcons).map((card) => card.tone) },
    { name: "the readiness kinds' chips", tones: Object.values(readinessKindTones) },
  ])("keeps $name readable, each in a colour of its own, in Light and Dark", ({ tones }) => {
    for (const mode of [light, dark]) {
      expect(tones.filter(({ text, fill }) => contrastRatio(hex(text, mode)!, hex(fill, mode)!) < MIN_CONTRAST)).toEqual([]);
      expect(new Set(tones.map(({ fill }) => hex(fill, mode))).size).toBe(tones.length);
      // Red is for deleting and for what is wrong.
      expect(tones.map(({ text }) => hex(text, mode))).not.toContain(hex("--error", mode));
    }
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

  it("has the graphite page and the deep green sidebar, each token at its chosen value", () => {
    const darkOnly = values(darkCss);
    for (const [name, value] of Object.entries(palette)) expect(darkOnly.get(name), name).toBe(value);
  });

  it("keeps the sidebar's words and icons readable on it, and on a link under the pointer", () => {
    const pairs = [["--sidebar-text", "--sidebar"], ["--sidebar-text-soft", "--sidebar"], ["--sidebar-text-strong", "--sidebar"],
      ["--sidebar-label", "--sidebar"], ["--sidebar-placeholder", "--sidebar"], ["--sidebar-accent", "--sidebar"], ["--on-fill", "--sidebar"],
      ["--sidebar-text", "--sidebar-hover"], ["--on-fill", "--sidebar-hover"]];
    const low = pairs.filter(([text, on]) => ratio(text, on) < MIN_CONTRAST).map(([text, on]) => `${text} on ${on}: ${ratio(text, on).toFixed(2)}`);
    expect(low).toEqual([]);
  });

  it("keeps placeholder and footer words readable on the page and on cards", () => {
    const pairs = [["--placeholder-text", "--surface"], ["--placeholder-text", "--background"], ["--app-footer-fg", "--background"],
      ["--empty-icon", "--empty-icon-bg"]];
    const low = pairs.filter(([text, on]) => ratio(text, on) < MIN_CONTRAST).map(([text, on]) => `${text} on ${on}: ${ratio(text, on).toFixed(2)}`);
    expect(low).toEqual([]);
  });

  it("sets the sidebar apart from the page: a green, not the page's grey", () => {
    const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex("--sidebar")!.slice(at, at + 2), 16));
    expect(g).toBeGreaterThan(r * 2);
    expect(g).toBeGreaterThan(b);
    expect(hex("--sidebar")).not.toBe(hex("--background"));
    // Record links and skill chips carry no green: their words are a neutral grey.
    for (const name of ["--record-bubble-fg", "--skill-chip-fg"]) {
      const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(hex(name)!.slice(at, at + 2), 16));
      expect(Math.max(red, green, blue) - Math.min(red, green, blue), name).toBeLessThan(20);
      expect(green, name).toBeLessThanOrEqual(blue);
    }
  });

  it("leaves the status colours as they are", () => {
    const darkOnly = values(darkCss);
    expect(darkOnly.get("--status-preparation-bg")).toBe("#3f2623");
    expect(darkOnly.get("--status-preparation-fg")).toBe("#f5b3aa");
    expect(darkOnly.get("--status-pending-bg")).toBe("#372b0b");
    expect(darkOnly.get("--status-finished-fg")).toBe("#9cd2b9");
  });
});
