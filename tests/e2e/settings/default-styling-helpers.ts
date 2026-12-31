import { expect, type Page } from "@playwright/test";
import { pageLoaded } from "../loading";
import { caughtUp } from "../settled";
import { cancelEditing, inspectorTab, saveAndExit, saveChanges, startEditing } from "../live-edit";
import { pressFrame } from "./page-grid-helpers";

// Default styling: the routed pages the sweeps
// visit, and saving each page's code layout so it draws on its page grid, as
// pages with a saved layout do (a page with none renders its code as is).
// A page with no cards in its code (Marketing › SEO and Website) shows only
// its "Nothing here yet" and has no grid to measure.
export const sweepScreens = [
  "/", "/leads", "/leads/dashboard", "/leads/contracts", "/leads/payment", "/proposals",
  "/sales/overview", "/sales/pipeline", "/sales/time-tracking", "/marketing/overview", "/documents/overview",
  "/sales/past-events", "/sales/network", "/sales/analytics", "/marketing/socials",
  "/inventory", "/inventory/order",
  "/inventory/order/approvals", "/kitchen/ingredients", "/inventory/bar",
  "/recipes", "/kitchen/overview", "/kitchen/menus", "/events/overview",
  "/beos", "/production", "/sales/network?view=venues", "/vendors", "/staff", "/staffing/my-schedule", "/staffing/schedule", "/compensation/hours", "/compensation/earnings", "/compensation/staff-hours", "/compensation/payroll",
  "/documents", "/settings?tab=profile", "/tasks", "/tasks/all", "/tasks/templates", "/sops", "/analytics/overview",
  "/settings", "/company-settings/company", "/company-settings/staff", "/company-settings/inventory", "/developer/connections?tab=usage",
];

// Saves the page's layout as the code lays it out: one change (Show on phones
// off for the first block, which matters only below 900 px) so Save is on.
export async function saveCodeLayout(page: Page, path: string, open = async () => { await page.goto(`/#${path}`); }) {
  await open();
  await startEditing(page);
  const block = page.locator(".page-grid-editing > .page-grid-frame > .grid-line > [data-block-id]").first();
  await block.waitFor({ timeout: 10_000 }).catch(() => {});
  // Cards that are still loading move the first block's frame under the press.
  // (A few record-page cards keep loading against the test Worker.)
  await pageLoaded(page).catch(() => {});
  if (await block.count()) {
    await pressFrame(block);
    const toggle = (await inspectorTab(page, "Layout")).getByRole("checkbox", { name: "Show on Phones" });
    if (await toggle.count()) await toggle.click();
  }
  if (await saveChanges(page).isEnabled()) await saveAndExit(page);
  else await cancelEditing(page);
  await page.reload();
  await expect(page.locator(".page-grid").first(), path).toBeVisible();
  // Lists and cards load after the grid. A few record-page cards (an event's
  // proposal and staffing) keep loading against the test Worker; they are
  // measured as they are.
  await caughtUp(page);
  await pageLoaded(page).catch(() => {});
}

// What the sweeps measure on a page, in view mode.
export type BlockReport = {
  id: string;
  // How far the lowest edge of the block's card surfaces (anything that paints
  // a background, border or shadow across the block's width, form controls
  // and table cells aside) and its content stops above the block's bottom
  // edge, px.
  shortBy: number;
  // Whether the block has a fold control.
  folds: boolean;
  // Descendants that reach past the block's right edge, by class.
  overflow: string[];
};

export async function reportBlocks(page: Page): Promise<BlockReport[]> {
  return page.evaluate(() => {
    const rect = (element: Element) => element.getBoundingClientRect();
    const paints = (element: Element) => {
      const style = getComputedStyle(element);
      return style.backgroundColor !== "rgba(0, 0, 0, 0)" || style.borderTopWidth !== "0px" || style.boxShadow !== "none";
    };
    return [...document.querySelectorAll<HTMLElement>(".page-grid .page-grid-block")]
      .filter((block) => !block.dataset.folded && rect(block).height > 0)
      .map((block) => {
        const box = rect(block);
        const surfaces = [block, ...block.querySelectorAll("*")].filter(
          (element) =>
            !element.closest("table, input, select, textarea, button, .fb-select, .search-input") &&
            rect(element).width >= box.width - 2 &&
            rect(element).height > 0 &&
            paints(element),
        );
        // Content under a card (a hint line) is the organizer too: what counts
        // is the lowest of the card surfaces and the content, with its margin.
        const content = [...block.querySelectorAll("*")].filter((element) => {
          const style = getComputedStyle(element);
          return rect(element).height > 1 && style.position !== "absolute" && style.position !== "fixed" && style.visibility !== "hidden" && !element.closest("table, .sr-only");
        });
        const bottoms = [
          ...surfaces.map((element) => rect(element).bottom),
          ...content.map((element) => rect(element).bottom + Math.max(0, parseFloat(getComputedStyle(element).marginBottom) || 0)),
        ];
        const lowest = bottoms.length ? Math.max(...bottoms) : box.bottom;
        const overflow = [...block.querySelectorAll("*")]
          // Wide tables scroll inside their own scroller; what overflows is
          // what pokes out of the card itself.
          .filter((element) => !element.closest(".table-scroll, .layout-card-scroll, .calendar-grid-part") && rect(element).width > 0 && rect(element).right > box.right + 1)
          .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`);
        return {
          id: block.dataset.blockId ?? "",
          shortBy: Math.round(box.bottom - lowest),
          folds: Boolean(block.querySelector(".section-fold[aria-expanded]")),
          overflow,
        };
      });
  });
}

// Each table's look on the page: its header fill and text size, its
// cell text size and the line under a row. FullCalendar's own grid and tables
// inside documents (rich text, the proposal editor) aren't app tables.
export type TableLook = { table: string; headerFill: string; headerPx: string; cellPx: string; divider: string };
export async function reportTables(page: Page): Promise<TableLook[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLTableElement>("main table")]
      .filter((table) => !table.closest(".calendar-grid-part, .tiptap, .doc-page, .rich-field-content, .rich-view-table, .print-page, .document-preview") && table.getBoundingClientRect().width > 0)
      .map((table) => {
        const th = table.querySelector("thead th") ?? table.querySelector("th");
        const rows = [...table.querySelectorAll("tbody tr")];
        const td = rows.length > 1 ? rows[0].querySelector("td") : null;
        const style = (element: Element | null) => (element ? getComputedStyle(element) : null);
        return {
          table: `${table.getAttribute("aria-label") ?? ""}.${[...table.classList].join(".")}|${table.parentElement?.className ?? ""}`,
          headerFill: th && !th.closest(".sr-only") ? style(th)!.backgroundColor : "",
          headerPx: th && !th.closest(".sr-only") ? style(th)!.fontSize : "",
          cellPx: td ? style(td)!.fontSize : "",
          divider: td ? `${style(td)!.borderBottomWidth} ${style(td)!.borderBottomStyle} ${style(td)!.borderBottomColor}` : "",
        };
      }),
  );
}

// The look of each element kind on the page, keyed by kind and its
// shared variant (a Button's variant and size, a Dropdown's variant), so a
// sweep can find any element drawn its own way. Looks the Admin set on a
// block (layout-* classes) and the live editor's own controls aren't counted.
export type ElementLook = { kind: string; look: string; where: string };
export async function reportElements(page: Page): Promise<ElementLook[]> {
  return page.evaluate(() => {
    const kinds: Record<string, { selector: string; variant: (element: Element) => string; props: string[] }> = {
      button: {
        selector: "button.btn, a.btn",
        variant: (element) => [...element.classList].filter((name) => /^btn-/.test(name)).sort().join(".") || "default",
        props: ["border-radius", "font-size", "font-weight", "border-top-width", "background-color", "border-top-color", "color"],
      },
      dropdown: {
        selector: "button.fb-select",
        variant: (element) => [...element.classList].filter((name) => /^fb-select--/.test(name)).sort().join(".") || "default",
        props: ["border-radius", "font-size", "border-top-width", "border-top-color", "background-color"],
      },
      input: {
        selector: "input:not([type]), input[type=text], input[type=search], input[type=number], input[type=date], input[type=email], input[type=tel], textarea",
        // A date filter's input sits inside its pill (the pill is the look);
        // the Salespeople picker's search sits inside its box the same way.
        variant: (element) => (element.closest(".search-input") ? "search" : element.closest(".filter-date-pill") ? "date-pill" : element.closest(".salespeople-box") ? "salespeople-box" : element.tagName.toLowerCase() === "textarea" ? "textarea" : "field"),
        props: ["border-radius", "font-size", "border-top-width", "border-top-color", "background-color"],
      },
      status: {
        selector: ".status-pill",
        variant: () => "bubble",
        props: ["border-radius", "font-size", "font-weight", "padding-left", "display"],
      },
      badge: {
        selector: ".badge",
        variant: () => "badge",
        props: ["border-radius", "font-size", "font-weight", "padding-left"],
      },
      filterBar: {
        selector: ".filter-row",
        variant: () => "filter-row",
        props: ["column-gap", "background-color", "border-top-width", "margin-bottom"],
      },
      card: {
        selector: ".panel, .dashboard-card",
        variant: () => "card",
        props: ["background-color", "border-top-width", "border-top-color", "border-top-left-radius", "box-shadow"],
      },
    };
    const out: { kind: string; look: string; where: string }[] = [];
    for (const [kind, spec] of Object.entries(kinds))
      for (const element of document.querySelectorAll(spec.selector)) {
        if (element.closest("[class*='layout-styled'], [class*='layout-preset'], [class*='layout-button-'], [class*='layout-custom'], [class*='layout-radius'], [class*='layout-border'], .page-editor-shell, .layout-inspector, .editor-panel, [role='dialog'], .fb-select-list, .fixed-page-header [data-variant]")) continue;
        if (!(element as HTMLElement).offsetParent && getComputedStyle(element).position !== "fixed") continue;
        // The danger button and the segmented control are the two variants.
        if (kind === "button" && /btn-destructive/.test((element as HTMLElement).className)) continue;
        if (element.closest("[role='radiogroup'], .segmented")) continue;
        const style = getComputedStyle(element);
        out.push({
          kind: `${kind}:${spec.variant(element)}`,
          // A flex item's inline-flex computes as flex (blockified): one look.
          look: spec.props.map((prop) => `${prop}=${style.getPropertyValue(prop).replace(/^inline-/, "")}`).join(" ") + (kind === "status" ? ` dot=${getComputedStyle(element, "::before").content !== "none"}` : ""),
          where: `${element.tagName.toLowerCase()}.${[...element.classList].join(".")} in ${element.parentElement?.className ?? ""}`.slice(0, 160),
        });
      }
    return out;
  });
}
