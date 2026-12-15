import { describe, expect, it } from "vitest";
import { emptyLayout, layoutDocSchema, layoutProblems, type BlockStyle } from "../../shared/layout";
import {
  cleanDefaults,
  organizerStyle,
  ownsLook,
  pageDefaultsCss,
  pageDefaultsProblems,
  pageTitleCss,
  resolveDefaults,
  withoutOwnLook,
  type PageDefaults,
} from "../../shared/page-defaults";
import { styleClass, styleVars } from "../../src/app/live-edit/layout-style-view";

// Page defaults over app defaults, organizers that set their own
// look keep it, the Page title's size only in the app defaults, and text saved
// with per-element Advanced settings still rendering the same.

const app: PageDefaults = { preset: "outline", accent: "#327459", between: "normal", texts: { body: { px: 13 }, pageTitle: { px: 26 } } };

describe("page defaults resolution", () => {
  it("takes the page's own values over the app's, kind by kind", () => {
    const page: PageDefaults = { accent: "#a91e34", texts: { body: { bold: true } } };
    const shown = resolveDefaults(page, app);
    expect(shown.preset).toBe("outline");
    expect(shown.accent).toBe("#a91e34");
    expect(shown.texts?.body).toEqual({ px: 13, bold: true });
  });

  it("uses the app defaults when the page has none, and nothing when neither does", () => {
    expect(resolveDefaults(undefined, app).accent).toBe("#327459");
    expect(resolveDefaults(undefined, undefined)).toEqual({});
  });

  it("takes the Page title size from the app only", () => {
    const page = { texts: { pageTitle: { px: 40, bold: true } } } as PageDefaults;
    expect(resolveDefaults(page, app).texts?.pageTitle).toEqual({ px: 26, bold: true });
    expect(resolveDefaults(page, undefined).texts?.pageTitle).toEqual({ bold: true });
    expect(pageDefaultsProblems(page)).toHaveLength(1);
    expect(pageDefaultsProblems({ texts: { pageTitle: { bold: true } } })).toHaveLength(0);
  });

  it("drops empty parts so an emptied set is no set", () => {
    expect(cleanDefaults({ texts: { body: {} } })).toBeUndefined();
    expect(cleanDefaults({ accent: "#a91e34", texts: {} })).toEqual({ accent: "#a91e34" });
  });
});

describe("organizers and the page defaults", () => {
  it("draws an organizer without its own look in the page's look and accent", () => {
    const style = organizerStyle({ paddingPx: { top: 14, right: 14, bottom: 14, left: 14 } }, { preset: "outline", accent: "#a91e34" });
    expect(style).toMatchObject({ preset: "outline", accent: "#a91e34" });
    expect(styleVars(style)).toMatchObject({ "--layout-accent": "#a91e34" });
  });

  it("keeps an organizer's own Stripe look; resetting it follows the page", () => {
    const own: BlockStyle = { preset: "stripe", accent: "#123456", paddingPx: { top: 8, right: 8, bottom: 8, left: 8 } };
    expect(ownsLook(own)).toBe(true);
    expect(organizerStyle(own, { preset: "outline", accent: "#a91e34" })).toMatchObject({ preset: "stripe", accent: "#123456" });
    const reset = withoutOwnLook(own);
    expect(reset).toEqual({ paddingPx: own.paddingPx });
    expect(organizerStyle(reset, { preset: "outline" })).toMatchObject({ preset: "outline" });
  });

  it("fills spacing, text color and buttons one by one, even for an own look", () => {
    const style = organizerStyle({ preset: "soft", buttonShape: "pill" }, { inside: "roomy", text: "#222222", buttonShape: "square", buttonSize: "large" });
    expect(style).toMatchObject({ preset: "soft", text: "#222222", buttonShape: "pill", paddingPx: { top: 24, right: 24, bottom: 24, left: 24 } });
    expect(style?.buttonSize).toBeUndefined();
  });
});

describe("page text CSS", () => {
  it("writes body text rules for the page, scoped and with no specificity", () => {
    const css = pageDefaultsCss("events", { texts: { body: { px: 14, bold: true } } });
    expect(css).toContain(':where(.page-grid[data-page-defaults="events"])');
    expect(css).toContain("font-size: 14px");
    expect(css).toContain("font-weight");
  });

  it("writes the page title rule from the app set only", () => {
    expect(pageTitleCss(app)).toContain("font-size: 26px");
    expect(pageTitleCss(undefined)).toBe("");
  });

  it("an element's saved Advanced look still draws through its own vars and classes", () => {
    const saved: BlockStyle = { font: { px: 18, bold: true, italic: true, underline: true, lineHeight: 1.6, align: "center", upper: true, highlight: "#ffee88" } };
    expect(styleVars(saved, "body")).toMatchObject({ "--font-size": "18px", "--font-decor": "underline", "--font-line": "1.6", "--font-align": "center", "--font-highlight": "#ffee88" });
    for (const name of ["layout-font-size", "layout-font-bold", "layout-font-italic", "layout-font-upper"]) expect(styleClass(saved, "body")).toContain(name);
    // The page's rules sit under :where(), so the element's own classes win.
    expect(pageDefaultsCss("events", { texts: { body: { px: 12 } } })).toMatch(/^:where\(/);
  });

  it("accepts a version 8 layout with page defaults and refuses a page title size in it", () => {
    const doc = { ...emptyLayout(), defaults: { accent: "#a91e34" } };
    const parsed = layoutDocSchema.safeParse(doc);
    expect(parsed.success && parsed.data.defaults).toEqual({ accent: "#a91e34" });
    const bad = layoutDocSchema.parse({ ...doc, defaults: { texts: { pageTitle: { px: 30 } } } });
    expect(layoutProblems("events", bad).map((problem) => problem.path)).toContain("defaults.texts.pageTitle");
  });
});
