import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, expect, it } from "vitest";
import { TestAuth } from "../auth-provider";
import { FoldableSections, Section } from "../../src/components/shared";
import { BlockFoldConfigContext, BlockFoldContext, FoldAllButton, FoldAllProvider, HostPageFoldsContext, NoFoldAll, readFolded } from "../../src/components/shared/card-fold";
import { PageLayoutProvider, type PageLayout } from "../../src/app/live-edit/layout-context";
import { FoldSettings } from "../../src/app/live-edit/inspector-tabs";
import { emptyLayout, type CardFoldConfig } from "../../shared/layout";

// The Admin chooses whether each card can collapse and how it starts. On a
// page grid (the block's fold reporter) a card with no saved setting follows
// its page: it folds, except on a single-row page.

const mount = (node: ReactNode) => render(<TestAuth>{node}</TestAuth>);
const inBlock = (fold: CardFoldConfig | null, node: ReactNode) => <BlockFoldConfigContext.Provider value={fold}>{node}</BlockFoldConfigContext.Provider>;
// A page grid's block: the grid hands its outermost card a fold reporter.
const onGrid = (fold: CardFoldConfig | null, node: ReactNode) => <BlockFoldContext.Provider value={() => {}}>{inBlock(fold, node)}</BlockFoldContext.Provider>;

beforeEach(() => window.localStorage.clear());

// A page's grid: its cards read the page key from the page's layout.
const onPage = (pageKey: string, node: ReactNode) => {
  const layout: PageLayout = { pageKey, doc: emptyLayout(), saved: emptyLayout(), record: null, editing: false, update: () => {}, reset: () => {}, dirty: false };
  return <PageLayoutProvider value={layout}>{node}</PageLayoutProvider>;
};

it("on a page grid, a card saved as can't collapse has no fold arrow and shows open", () => {
  mount(<FoldableSections defaultOpen={false}>{onGrid({ allowed: false, start: "collapsed", stamp: "s1" }, <Section title="Event details"><p>Venue</p></Section>)}</FoldableSections>);
  expect(screen.queryByRole("button", { name: /fold event details/i })).not.toBeInTheDocument();
  expect(screen.getByText("Venue")).toBeVisible();
});

it("on a single-row page a card with no saved setting doesn't fold", () => {
  mount(onPage("staff.list", onGrid(null, <Section title="Team"><p>Rota</p></Section>)));
  expect(screen.queryByRole("button", { name: /fold team/i })).not.toBeInTheDocument();
  expect(screen.getByText("Rota")).toBeVisible();
});

it("on a single-row page a card someone left collapsed opens, since it can no longer collapse", async () => {
  const user = userEvent.setup();
  const allowed = mount(onPage("staff.list", onGrid({ allowed: true, start: "open", stamp: "s1" }, <Section title="Team"><p>Rota</p></Section>)));
  await user.click(screen.getByRole("button", { name: "Fold Team" }));
  expect(screen.getByText("Rota")).not.toBeVisible();
  allowed.unmount();
  mount(onPage("staff.list", onGrid(null, <Section title="Team"><p>Rota</p></Section>)));
  expect(screen.getByText("Rota")).toBeVisible();
});

it("on a single-row page a card the Admin allowed to collapse folds, and starts as set", () => {
  mount(onPage("leads.inbox", onGrid({ allowed: true, start: "collapsed", stamp: "s1" }, <Section title="Reminders"><p>Call back</p></Section>)));
  expect(screen.getByRole("button", { name: "Unfold Reminders" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByText("Call back")).not.toBeVisible();
});

it("a single-row page's card drawn on another page folds there, unless it was saved as can't collapse", () => {
  const elsewhere = (fold: CardFoldConfig | null) => (
    <HostPageFoldsContext.Provider value={true}>
      {onPage("leads.inbox", onGrid(fold, <Section title="Reminders"><p>Call back</p></Section>))}
    </HostPageFoldsContext.Provider>
  );
  const open = mount(elsewhere(null));
  expect(screen.getByRole("button", { name: "Fold Reminders" })).toHaveAttribute("aria-expanded", "true");
  open.unmount();
  mount(elsewhere({ allowed: false, start: "open", stamp: "s1" }));
  expect(screen.queryByRole("button", { name: /fold reminders/i })).not.toBeInTheDocument();
});

it("on any other page a card with no saved setting folds", () => {
  mount(onPage("events.detail", onGrid(null, <Section title="Menu"><p>Courses</p></Section>)));
  expect(screen.getByRole("button", { name: "Fold Menu" })).toHaveAttribute("aria-expanded", "true");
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

it("Collapse all folds every card that can collapse, and hides when no card can", async () => {
  const user = userEvent.setup();
  const view = mount(
    <FoldAllProvider>
      <FoldAllButton />
      {onGrid({ allowed: false, start: "open" }, <Section title="Event details" collapsible><p>Venue</p></Section>)}
      {onGrid({ allowed: true, start: "open", stamp: "s1" }, <Section title="Payments"><p>Deposit</p></Section>)}
    </FoldAllProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Collapse" }));
  expect(screen.getByText("Venue")).toBeVisible();
  expect(screen.getByText("Deposit")).not.toBeVisible();
  view.unmount();
  mount(
    <FoldAllProvider>
      <FoldAllButton />
      {onGrid({ allowed: false, start: "open" }, <Section title="Event details" collapsible><p>Venue</p></Section>)}
      {onGrid({ allowed: false, start: "open" }, <Section title="Payments"><p>Deposit</p></Section>)}
    </FoldAllProvider>,
  );
  expect(screen.queryByRole("button", { name: /collapse|expand/i })).not.toBeInTheDocument();
});

it("a page with Collapse all switched off shows no button, and its cards still fold one by one", async () => {
  const user = userEvent.setup();
  mount(
    <FoldAllProvider>
      <NoFoldAll />
      <FoldAllButton />
      {onGrid({ allowed: true, start: "open", stamp: "s1" }, <Section title="Payments"><p>Deposit</p></Section>)}
    </FoldAllProvider>,
  );
  expect(screen.queryByRole("button", { name: /^(collapse|expand)$/i })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Fold Payments" }));
  expect(screen.getByText("Deposit")).not.toBeVisible();
});

it("the card's Can collapse box saves the choice with a stamp, and Starts shows only while it can collapse", async () => {
  const user = userEvent.setup();
  const saved: (CardFoldConfig | undefined)[] = [];
  const settings = (fold: CardFoldConfig | undefined, pageFolds: boolean) => <FoldSettings fold={fold} pageFolds={pageFolds} onChange={(next) => saved.push(next)} />;
  // A single-row page, nothing saved: off, with no Starts choice.
  const first = mount(settings(undefined, false));
  expect(screen.getByRole("checkbox", { name: "Can Collapse" })).not.toBeChecked();
  expect(screen.queryByRole("group", { name: "Starts" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("checkbox", { name: "Can Collapse" }));
  expect(saved[0]).toMatchObject({ allowed: true, start: "open" });
  expect(saved[0]?.stamp).toBeTruthy();
  first.unmount();
  // Any other page, nothing saved: on; turning it off is saved too.
  const second = mount(settings(undefined, true));
  expect(screen.getByRole("checkbox", { name: "Can Collapse" })).toBeChecked();
  expect(screen.getByRole("group", { name: "Starts" })).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: "Can Collapse" }));
  expect(saved[1]).toMatchObject({ allowed: false, start: "open" });
  second.unmount();
  // A saved choice shows as saved and keeps how the card starts.
  mount(settings({ allowed: true, start: "collapsed", stamp: "s1" }, false));
  expect(screen.getByRole("checkbox", { name: "Can Collapse" })).toBeChecked();
  expect(screen.getByRole("button", { name: "Collapsed" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("checkbox", { name: "Can Collapse" }));
  expect(saved[2]).toMatchObject({ allowed: false, start: "collapsed" });
  await user.click(screen.getByRole("button", { name: "Use the Page's Setting" }));
  expect(saved[3]).toBeUndefined();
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
