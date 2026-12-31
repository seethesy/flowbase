import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { myNotificationsLink, myProfileLink } from "../../shared/settings-tabs";

// Settings › Profile and the link to the notification settings on it.
vi.mock("../../src/app/auth", async (original) => ({ ...(await original<object>()), useAuth: () => ({ user: { id: "a2000000-0000-4000-8000-000000000001" } }) }));
vi.mock("../../src/features/home/notification-settings", () => ({ EmailSettings: () => <p>Email and text choices</p> }));
let show: (cards: string[]) => void = () => {};
vi.mock("../../src/features/staff/staff-profile", () => ({
  StaffProfile: ({ onVisibleCards }: { onVisibleCards: (cards: string[]) => void }) => {
    show = onVisibleCards;
    return <div data-block-id="notification-preferences">The card</div>;
  },
}));
const { MyProfile } = await import("../../src/features/settings/tabs/my-profile");

const scrolled: Element[] = [];
const original = Element.prototype.scrollIntoView;
beforeEach(() => {
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
});
afterEach(() => { Element.prototype.scrollIntoView = original; });

const open = (at: string) =>
  render(<RouterProvider router={createMemoryRouter([{ path: "/settings", element: <MyProfile /> }], { initialEntries: [at] })} />);
const card = () => screen.getByText("The card");

it("opens the link at the card, once the page has said which cards it shows", () => {
  open(myNotificationsLink);
  expect(scrolled).toEqual([]);
  act(() => show(["staff-facts", "notification-preferences"]));
  expect(new Set(scrolled)).toEqual(new Set([card()]));
  expect(screen.queryByText("Email and text choices")).toBeNull();
});

it("shows the settings on their own above the page when it doesn't have the card", () => {
  open(myNotificationsLink);
  act(() => show(["staff-facts"]));
  const alone = screen.getByText("Email and text choices");
  expect(alone.compareDocumentPosition(card())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(scrolled.at(-1)).toContainElement(alone);
});

it("leaves the page as it is on any other link to it", () => {
  open(myProfileLink);
  act(() => show(["staff-facts"]));
  expect(screen.queryByText("Email and text choices")).toBeNull();
  expect(scrolled).toEqual([]);
});
