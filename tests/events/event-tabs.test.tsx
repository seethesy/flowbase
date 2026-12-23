import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { menuTabs, type EventTab, type EventTabState } from "../../shared/event-tabs";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { CardActions, EventTabPanel, EventTabsRow, useCardActions, useCardTabs } from "../../src/features/events/event-tabs";
import { TestAuth } from "../auth-provider";

// The tabs of the event page's Menu and Pull List cards.
const eventId = "c7360000-0000-4000-8000-0000000000e1";
const tab = (name: EventTab, on: boolean, rows = 0, canEdit = true): EventTabState => ({ tab: name, on, rows, canEdit });

function Card({ start, first }: { start: EventTabState[]; first?: EventTab }) {
  const [states, setStates] = useState(start);
  const card = useCardTabs({ eventId, tabs: menuTabs, states, onChange: setStates, first });
  const actions = useCardActions();
  return (
    <section>
      <header aria-label="Heading">{actions.slot}</header>
      <EventTabsRow card={card} label="Menu" />
      {card.active ? (
        <EventTabPanel tab={card.active} actions={actions.element}>
          <CardActions><button>{`Print ${card.active}`}</button></CardActions>
          {`${card.active} rows`}
        </EventTabPanel>
      ) : "Nothing here"}
    </section>
  );
}

// The server's answers: what the tabs are now, and each change saved.
function serve(states: EventTabState[]) {
  const saved: [string, boolean][] = [];
  let now = states;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const name = String(input).split("/").at(-1)!;
      const { on } = JSON.parse(String(init.body)) as { on: boolean };
      saved.push([name, on]);
      now = now.map((each) => (each.tab === name ? { ...each, on } : each));
      return Response.json(now);
    }
    return Response.json({ choices: {}, hidden: [], tabs: now, canEdit: true });
  }));
  return saved;
}
const show = (states: EventTabState[], first?: EventTab) =>
  render(<TestAuth><Card start={states} first={first} /><ConfirmHost /></TestAuth>);
const tabNames = () => screen.queryAllByRole("tab").map((each) => each.textContent);

afterEach(() => vi.unstubAllGlobals());

describe("a card's tabs", () => {
  it("opens on Food, or on Drinks when the event has no Food", () => {
    const { unmount } = show([tab("food", true), tab("drinks", true)]);
    expect(screen.getByRole("tab", { name: "Food" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Food" })).toHaveTextContent("food rows");
    unmount();
    show([tab("food", false), tab("drinks", true)]);
    expect(screen.getByRole("tab", { name: "Drinks" })).toHaveAttribute("aria-selected", "true");
  });

  it("opens the tab an address names, and moves with the arrow keys", async () => {
    show([tab("food", true), tab("drinks", true)], "drinks");
    const drinks = screen.getByRole("tab", { name: "Drinks" });
    expect(drinks).toHaveAttribute("aria-selected", "true");
    drinks.focus();
    await userEvent.setup().keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Food" })).toHaveFocus();
    expect(screen.getByRole("tabpanel", { name: "Food" })).toBeInTheDocument();
  });

  it("puts the open tab's buttons in the card's heading", async () => {
    show([tab("food", true), tab("drinks", true)]);
    const heading = screen.getByRole("banner", { name: "Heading" });
    expect(heading).toHaveTextContent("Print food");
    await userEvent.setup().click(screen.getByRole("tab", { name: "Drinks" }));
    expect(heading).toHaveTextContent(/^Print drinks$/);
  });

  it("shows only the tabs to people who can't change them", () => {
    show([tab("food", true, 0, false), tab("drinks", false, 0, false)]);
    expect(tabNames()).toEqual(["Food"]);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("asks once before removing a tab with rows, naming how many", async () => {
    // Two rows were added since the page loaded.
    const saved = serve([tab("food", true), tab("drinks", true, 2)]);
    show([tab("food", true), tab("drinks", true)], "drinks");
    const user = userEvent.setup();
    const remove = async () => {
      await user.click(screen.getByRole("combobox", { name: "Drinks tab options" }));
      await user.click(screen.getByRole("option", { name: "Remove" }));
    };
    await remove();
    const ask = await screen.findByRole("alertdialog", { name: "Remove Drinks from this event?" });
    expect(ask).toHaveTextContent("Its 2 rows are hidden and kept");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(saved).toEqual([]);
    expect(tabNames()).toEqual(["Food", "Drinks"]);
    await remove();
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(tabNames()).toEqual(["Food"]));
    expect(saved).toEqual([["drinks", false]]);
  });

  it("removes an empty tab at once, and Add lists the missing tabs and opens the one added", async () => {
    const saved = serve([tab("food", true), tab("drinks", false)]);
    show([tab("food", true), tab("drinks", false)]);
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Food tab options" }));
    await user.click(screen.getByRole("option", { name: "Remove" }));
    await waitFor(() => expect(tabNames()).toEqual([]));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    // The keyboard goes on from Add with no tab left, and from the tab just added.
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Add a tab to Menu" })).toHaveFocus());
    await user.click(screen.getByRole("combobox", { name: "Add a tab to Menu" }));
    expect(screen.getAllByRole("option").map((each) => each.textContent)).toEqual(["Food", "Drinks"]);
    await user.click(screen.getByRole("option", { name: "Drinks" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Drinks" })).toHaveAttribute("aria-selected", "true"));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Drinks" })).toHaveFocus());
    expect(saved).toEqual([["food", false], ["drinks", true]]);
  });
});
