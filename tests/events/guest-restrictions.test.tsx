import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { GuestRestrictionsBlock } from "../../src/features/common/guest-restrictions";
import { GuestRestrictionsCard, type RestrictionsDraft } from "../../src/features/events/guest-restrictions-card";
import type { FlowEvent } from "../../shared/core-records";
import {
  confirmedText,
  guestRestrictionsInputSchema,
  noGuestRestrictions,
  restrictionsLine,
  restrictionState,
  sameRestrictions,
  type GuestRestrictions,
} from "../../shared/guest-restrictions";
import { tagIcon } from "../../shared/restriction-icons";
import { defaultListValues, fallbackSettings } from "../../shared/settings";
import { TestAuth } from "../auth-provider";

const savedAt = "2026-12-14T15:00:00.000Z";
const restrictions = (change: Partial<GuestRestrictions>): GuestRestrictions => ({ ...noGuestRestrictions, ...change });
const tagged = restrictions({ allergies: ["Peanuts", "Milk"], dietary: ["Vegan"], detail: "Fry oil shared with shellfish", updatedAt: savedAt });
const none = restrictions({ noneReported: { by: "Sky Lee", at: savedAt }, updatedAt: savedAt });

describe("guest restrictions", () => {
  it("are not reviewed until there is a tag or a confirmation, whatever the detail says", () => {
    expect(restrictionState(noGuestRestrictions)).toBe("not_reviewed");
    expect(restrictionState(restrictions({ detail: "Ask about nuts" }))).toBe("not_reviewed");
    expect(restrictionState(none)).toBe("none_reported");
    expect(restrictionState(restrictions({ dietary: ["Vegan"] }))).toBe("restrictions");
  });

  it("read as one line, with None for an empty column", () => {
    expect(restrictionsLine(tagged)).toBe("Allergies: Peanuts, Milk · Dietary: Vegan");
    expect(restrictionsLine(restrictions({ allergies: ["Milk"] }))).toBe("Allergies: Milk · Dietary: None");
    expect(restrictionsLine(noGuestRestrictions)).toBe("Guest restrictions not reviewed");
    expect(restrictionsLine(none)).toBe("No guest restrictions reported");
    expect(confirmedText(none.noneReported!)).toBe("Confirmed by Sky Lee, Dec 14.");
  });

  it("refuse none reported beside a tag, a long detail and a guest count", () => {
    const input = { allergies: [], dietary: [], detail: "", noneReported: true, loadedAt: null };
    expect(guestRestrictionsInputSchema.safeParse(input).success).toBe(true);
    expect(guestRestrictionsInputSchema.safeParse({ ...input, dietary: ["Vegan"] }).success).toBe(false);
    expect(guestRestrictionsInputSchema.safeParse({ ...input, detail: "x".repeat(301) }).success).toBe(false);
    expect(guestRestrictionsInputSchema.safeParse({ ...input, count: 3 }).success).toBe(false);
    expect(guestRestrictionsInputSchema.parse({ ...input, noneReported: false, allergies: ["Milk", "Milk"] }).allergies).toEqual(["Milk"]);
  });

  it("are the same only with the same tags, detail and confirmation", () => {
    expect(sameRestrictions(tagged, { ...tagged, updatedAt: null })).toBe(true);
    expect(sameRestrictions(tagged, { ...tagged, dietary: [] })).toBe(false);
    expect(sameRestrictions(null, tagged)).toBe(false);
  });

  it("give every default tag a picture, and a new tag its column's", () => {
    expect(defaultListValues.allergen.map((label) => tagIcon("allergy", label))).not.toContain("triangle-alert");
    expect([tagIcon("allergy", "Shellfish"), tagIcon("allergy", "Fish"), tagIcon("allergy", "Peanuts"), tagIcon("allergy", "Tree nuts")])
      .toEqual(["shell", "fish", "bean", "nut"]);
    expect([tagIcon("dietary", "Vegan"), tagIcon("dietary", "Gluten-free"), tagIcon("dietary", "Halal")]).toEqual(["vegan", "wheat-off", "leaf"]);
    expect(tagIcon("allergy", "Kiwi")).toBe("triangle-alert");
  });
});

describe("the guest restrictions block", () => {
  it("shows Allergies and Dietary side by side with the detail under both, and None for an empty column", () => {
    const { container, rerender } = render(<GuestRestrictionsBlock value={tagged} />);
    const column = (tone: string) => container.querySelector(`[data-restrictions-column="${tone}"]`) as HTMLElement;
    expect(within(column("allergy")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Peanuts", "Milk"]);
    expect(within(column("dietary")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Vegan"]);
    // Every tag and both headings carry a picture.
    expect(container.querySelectorAll("li svg")).toHaveLength(3);
    expect(container.querySelectorAll("h3 svg")).toHaveLength(2);
    expect(screen.getByText("Fry oil shared with shellfish")).toBeInTheDocument();
    rerender(<GuestRestrictionsBlock value={{ ...tagged, dietary: [] }} />);
    expect(column("dietary")).toHaveTextContent("None");
  });

  it("says when nobody has reviewed them and when the client reported none", () => {
    const { rerender } = render(<GuestRestrictionsBlock value={noGuestRestrictions} />);
    expect(screen.getByRole("heading", { name: "Guest restrictions not reviewed" })).toBeInTheDocument();
    expect(screen.getByText(/Nobody has entered allergies or dietary needs/)).toBeInTheDocument();
    rerender(<GuestRestrictionsBlock value={none} />);
    expect(screen.getByRole("heading", { name: "No guest restrictions reported" })).toBeInTheDocument();
    expect(screen.getByText("Confirmed by Sky Lee, Dec 14.")).toBeInTheDocument();
  });
});

describe("the Guest restrictions card", () => {
  const eventId = "e0000000-0000-4000-8000-000000000950";
  const eventWith = (guestRestrictions?: GuestRestrictions) => ({ id: eventId, title: "Synthetic gala", guestRestrictions }) as FlowEvent;
  let sent: Record<string, unknown>[];
  beforeEach(() => {
    queryClient.clear();
    sent = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith("/api/settings")) return Response.json(fallbackSettings);
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ error: { code: "STALE", message: "Changed.", requestId: "00000000-0000-4000-8000-000000000001" } }, { status: 409 });
    });
  });
  function Card({ event, canEdit, onStale }: { event: FlowEvent; canEdit: boolean; onStale: () => void }) {
    const [draft, setDraft] = useState<RestrictionsDraft | null>(null);
    return <GuestRestrictionsCard event={event} canEdit={canEdit} draft={draft} onDraft={setDraft} onSaved={() => undefined} onStale={onStale} />;
  }
  const mount = (event: FlowEvent, canEdit = true, onStale = () => undefined) => render(
    <TestAuth><QueryClientProvider client={queryClient}>
      <RouterProvider router={createMemoryRouter([{ path: "/", element: <Card event={event} canEdit={canEdit} onStale={onStale} /> }])} />
    </QueryClientProvider></TestAuth>,
  );

  it("reads Not reviewed yet for an event nobody has filled in, with no Edit for a reader", () => {
    mount(eventWith(), false);
    expect(screen.getByText("Not reviewed yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit guest restrictions" })).toBeNull();
  });

  it("disables No restrictions while a tag is there, clears it when one is added, and has no number box", async () => {
    mount(eventWith(none));
    fireEvent.click(screen.getByRole("button", { name: "Edit guest restrictions" }));
    const tick = screen.getByRole("checkbox", { name: "No restrictions reported by the client" });
    expect(tick).toBeChecked();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "Add an allergy" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([...defaultListValues.allergen]);
    fireEvent.click(screen.getByRole("option", { name: "Milk" }));
    expect(tick).not.toBeChecked();
    expect(tick).toBeDisabled();
    // A tag on the event isn't offered again.
    fireEvent.click(screen.getByRole("combobox", { name: "Add an allergy" }));
    expect(screen.queryByRole("option", { name: "Milk" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove Milk" }));
    expect(tick).toBeEnabled();
  });

  it("sends what it loaded, and starts again from the current version when someone else saved first", async () => {
    const onStale = vi.fn();
    mount(eventWith(tagged), true, onStale);
    fireEvent.click(screen.getByRole("button", { name: "Edit guest restrictions" }));
    const save = screen.getByRole("button", { name: "Save guest restrictions" });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Peanuts" }));
    fireEvent.click(save);
    await waitFor(() => expect(onStale).toHaveBeenCalled());
    expect(sent).toEqual([{ allergies: ["Milk"], dietary: ["Vegan"], detail: "Fry oil shared with shellfish", noneReported: false, loadedAt: savedAt }]);
    expect(screen.getByText(/changed since you opened them/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit guest restrictions" })).toBeInTheDocument();
  });
});
