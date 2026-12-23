import { expect, type Locator } from "@playwright/test";

// Fails when a visible control inside `root` overlaps a sibling,
// sits less than 4 px from a sibling on the same line, or extends past the
// root's box (its whole height when it scrolls). Siblings are elements with
// the same parent; controls are buttons, inputs, links, labels (a check with
// its name) and the like. A stepper's joined − value + parts count as one
// control. A menu or popover laid over the page (position absolute or fixed) is left
// out, as are screen-reader-only and zero-size elements.
export const CONTROL = "button, input, select, textarea, a, label, [role='button'], [role='tab'], [role='checkbox'], [role='switch'], [role='textbox'], [role='combobox']";
export const MIN_GAP = 4;

export type Crowding = { kind: "overlap" | "gap" | "outside"; what: string; other?: string; px: number };

export async function crowdingIn(root: Locator, minGap = MIN_GAP): Promise<Crowding[]> {
  return root.evaluate(
    (element, { selector, gap }) => {
      const problems: { kind: "overlap" | "gap" | "outside"; what: string; other?: string; px: number }[] = [];
      const name = (node: Element) =>
        `${node.tagName.toLowerCase()}${node.getAttribute("aria-label") ? `[${node.getAttribute("aria-label")}]` : ""} "${(node.textContent ?? "").trim().slice(0, 30)}"`;
      const shown = (node: Element) => {
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        if (style.visibility === "hidden" || style.display === "none" || box.width <= 1 || box.height <= 1) return false;
        // Laid over the page: a menu, a tooltip.
        for (let at: Element | null = node; at && at !== element; at = at.parentElement)
          if (["absolute", "fixed"].includes(getComputedStyle(at).position)) return false;
        return true;
      };
      const frame = element.getBoundingClientRect();
      // A root that scrolls up and down holds all its content, on screen or not.
      const scrolls = ["auto", "scroll"].includes(getComputedStyle(element).overflowY);
      const top = frame.top - (scrolls ? element.scrollTop : 0);
      const outer = { left: frame.left, right: frame.right, top, bottom: scrolls ? top + element.scrollHeight : frame.bottom };
      const controls = [...element.querySelectorAll(selector)].filter(shown);
      for (const control of controls) {
        const box = control.getBoundingClientRect();
        const past = Math.max(outer.left - box.left, box.right - outer.right, outer.top - box.top, box.bottom - outer.bottom);
        if (past > 1) problems.push({ kind: "outside", what: name(control), px: Math.round(past) });
      }
      // Each control against the element siblings beside it on the same line.
      const checked = new Set<Element>();
      for (const control of controls) {
        const parent = control.parentElement;
        if (!parent || checked.has(parent)) continue;
        checked.add(parent);
        // One compound control drawn as joined parts (a − 12 + stepper).
        if (parent.closest(".layout-stepper, [data-joined]")) continue;
        const row = [...parent.children].filter(shown);
        for (let i = 0; i < row.length; i += 1) {
          for (let j = i + 1; j < row.length; j += 1) {
            const a = row[i].getBoundingClientRect();
            const b = row[j].getBoundingClientRect();
            const sameLine = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
            if (!sameLine) continue;
            if (!row[i].matches(selector) && !row[j].matches(selector)) continue;
            const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            if (overlapX > 1) problems.push({ kind: "overlap", what: name(row[i]), other: name(row[j]), px: Math.round(overlapX) });
            else if (-overlapX < gap) problems.push({ kind: "gap", what: name(row[i]), other: name(row[j]), px: Math.round(-overlapX) });
          }
        }
      }
      return problems;
    },
    { selector: CONTROL, gap: minGap },
  );
}

export async function expectNoCrowding(root: Locator, minGap = MIN_GAP) {
  await expect(root).toBeVisible();
  expect(await crowdingIn(root, minGap)).toEqual([]);
}

// A row that scrolls sideways when it is long (a heading's tabs, each with its
// "Who sees" eye while the editor is open): controls past its edge are reached
// by scrolling, so only overlaps and tight gaps count.
export async function expectNoCrowdingInRow(row: Locator, minGap = MIN_GAP) {
  await expect(row).toBeVisible();
  expect((await crowdingIn(row, minGap)).filter((problem) => problem.kind !== "outside")).toEqual([]);
}
