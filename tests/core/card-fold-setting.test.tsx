import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, expect, it } from "vitest";
import { TestAuth } from "../auth-provider";
import { FoldableSections, Section } from "../../src/components/shared";
import { BlockFoldConfigContext, BlockFoldContext, FoldAllButton, FoldAllProvider, readFolded } from "../../src/components/shared/card-fold";
import type { CardFoldConfig } from "../../shared/layout";

// The Admin chooses how each card starts. On a page grid
// (the block's fold reporter) every card folds, whatever was saved.

const mount = (node: ReactNode) => render(<TestAuth>{node}</TestAuth>);
const inBlock = (fold: CardFoldConfig | null, node: ReactNode) => <BlockFoldConfigContext.Provider value={fold}>{node}</BlockFoldConfigContext.Provider>;
// A page grid's block: the grid hands its outermost card a fold reporter.
const onGrid = (fold: CardFoldConfig | null, node: ReactNode) => <BlockFoldContext.Provider value={() => {}}>{inBlock(fold, node)}</BlockFoldContext.Provider>;

beforeEach(() => window.localStorage.clear());

it("on a page grid, a card saved as can't collapse still folds and starts as set", () => {
  mount(<FoldableSections defaultOpen={false}>{onGrid({ allowed: false, start: "open" }, <Section title="Event details"><p>Venue</p></Section>)}</FoldableSections>);
  expect(screen.getByRole("button", { name: "Fold Event details" })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("Venue")).toBeVisible();
});

it("on a page grid, a card with no setting and no fold of its own in the code still folds", () => {
  mount(onGrid(null, <Section title="Totals"><p>12</p></Section>));
  expect(screen.getByRole("button", { name: "Fold Totals" })).toHaveAttribute("aria-expanded", "true");
});

it("off the page grid, the code decides as before", () => {
  mount(inBlock({ allowed: false, start: "open" }, <Section title="Event details"><p>Venue</p></Section>));
  expect(screen.queryByRole("button", { name: /fold event details/i })).not.toBeInTheDocument();
});

it("starts collapsed for someone who never folded it", () => {
  mount(inBlock({ allowed: true, start: "collapsed", stamp: "s1" }, <Section title="Payments"><p>Deposit</p></Section>));
  expect(screen.getByRole("button", { name: "Unfold Payments" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByText("Deposit")).not.toBeVisible();
});

it("resets a remembered choice once when the Admin changes how it starts, then remembers again", async () => {
  const user = userEvent.setup();
  const card = (fold: CardFoldConfig) => inBlock(fold, <Section title="Payments"><p>Deposit</p></Section>);
  const first = mount(card({ allowed: true, start: "collapsed", stamp: "s1" }));
  await user.click(screen.getByRole("button", { name: "Unfold Payments" }));
  first.unmount();
  // Same stamp: the person's choice (open) counts.
  const again = mount(card({ allowed: true, start: "collapsed", stamp: "s1" }));
  expect(screen.getByText("Deposit")).toBeVisible();
  again.unmount();
  // The Admin changed the start state (new stamp): collapsed once.
  const changed = mount(card({ allowed: true, start: "collapsed", stamp: "s2" }));
  expect(screen.getByText("Deposit")).not.toBeVisible();
  await user.click(screen.getByRole("button", { name: "Unfold Payments" }));
  changed.unmount();
  mount(card({ allowed: true, start: "collapsed", stamp: "s2" }));
  expect(screen.getByText("Deposit")).toBeVisible();
});

it("Collapse all folds every card on a page grid, and hides when no card can fold", async () => {
  const user = userEvent.setup();
  const view = mount(
    <FoldAllProvider>
      <FoldAllButton />
      {onGrid({ allowed: false, start: "open" }, <Section title="Event details" collapsible><p>Venue</p></Section>)}
      {onGrid({ allowed: true, start: "open", stamp: "s1" }, <Section title="Payments"><p>Deposit</p></Section>)}
    </FoldAllProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Collapse" }));
  expect(screen.getByText("Venue")).not.toBeVisible();
  expect(screen.getByText("Deposit")).not.toBeVisible();
  view.unmount();
  mount(
    <FoldAllProvider>
      <FoldAllButton />
      {inBlock({ allowed: false, start: "open" }, <Section title="Event details" collapsible><p>Venue</p></Section>)}
    </FoldAllProvider>,
  );
  expect(screen.queryByRole("button", { name: /collapse|expand/i })).not.toBeInTheDocument();
});

it("applies to the block's outermost card only; nested cards keep the code's setting", () => {
  mount(inBlock({ allowed: true, start: "collapsed", stamp: "s1" },
    <Section title="Payments"><Section title="Schedule"><p>Due dates</p></Section></Section>));
  expect(screen.getByRole("button", { name: "Unfold Payments" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Schedule/ })).not.toBeInTheDocument();
});

it("reads stored choices with and without a stamp", () => {
  window.localStorage.setItem("k1", "open");
  window.localStorage.setItem("k2", "closed:s1");
  expect(readFolded("k1")).toBe(false);
  expect(readFolded("k1", "s1")).toBeNull();
  expect(readFolded("k2", "s1")).toBe(true);
  expect(readFolded("k2", "s2")).toBeNull();
  expect(readFolded("k2")).toBe(true);
});
