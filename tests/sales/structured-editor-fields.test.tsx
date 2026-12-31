import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Venue } from "../../shared/core-records";
import { leadUpdateSchema, type Lead } from "../../shared/leads";
import { structuredDocumentSchema, type StructuredContext } from "../../shared/structured-document";
import { queryClient } from "../../src/app/queryClient";
import { leadChangesOf, leadDraftOf } from "../../src/features/sales/lead-draft";
import { FieldsEditor } from "../../src/features/sales/structured-editor/structured-editor";
import { TestAuth } from "../auth-provider";
import { choose } from "../dropdown-helpers";
import { SAMPLE_TEMPLATE, SAMPLE_VALUES } from "../fixtures/proposals/structured-sample";

// The Details of a proposal in the structured editor are its lead's: what a
// change there sends. Synthetic records only.
const leadId = "b0000000-0000-4000-8000-000000000001";
const now = "2026-10-20T14:30:00.000Z";
const venues = [["f0000000-0000-4000-8000-000000000001", "Synthetic Hall", "1 Hall St"], ["f0000000-0000-4000-8000-000000000002", "Synthetic Loft", "2 Loft Ave"]]
  .map(([id, name, address]): Venue => ({ id, name, address, jurisdiction: null, loadInNotes: "", parkingNotes: "", areas: [], contacts: null, archivedAt: null, createdAt: now, updatedAt: now }));
const lead: Lead = {
  id: leadId, receivedAt: now, channel: "webhook", source: "Bark", sourceLeadId: "bark-1001", sourceLeadUrl: "", socialHandle: "", purchased: false,
  name: "Maya Ortiz", email: "maya@example.com", phone: "(202) 555-0142", eventName: "Ortiz wedding", eventDate: null, eventTime: null, eventEndTime: null,
  venueId: venues[0].id, location: "1 Hall St", eventType: "Wedding", guestCount: 80, budget: "", message: "", status: "p_sent", latestEvent: null, notes: null, lostReason: "",
  firstRespondedAt: null, firstResponseSeconds: null, assignedSalespersonId: null, convertedClientId: null, convertedEventId: null, needsReview: false,
  mergedIntoLeadId: null, archivedAt: null, createdAt: now, updatedAt: now,
};
const context: StructuredContext = {
  proposalId: "5a5a0000-0000-4000-8000-000000000010", proposalTitle: "Ortiz proposal", leadId, eventId: null, eventTitle: "Ortiz wedding",
  versionId: null, versionNumber: null, template: SAMPLE_TEMPLATE, values: SAMPLE_VALUES, guestCount: 80, company: "", salesperson: null, you: null, pictures: {},
  document: structuredDocumentSchema.parse({ templateId: SAMPLE_TEMPLATE.templateId, templateVersionId: SAMPLE_TEMPLATE.id, templateVersion: 1, values: SAMPLE_VALUES }),
};

describe("what a save of the details sends", () => {
  const loaded = leadDraftOf(lead);

  it("is what was typed, with the values it had, and nothing when nothing changed", () => {
    expect(leadChangesOf(loaded, loaded)).toBeNull();
    const save = leadChangesOf(loaded, { ...loaded, guestCount: "120" });
    expect(save).toEqual({ guestCount: 120, was: { guestCount: 80 } });
    expect(leadUpdateSchema.safeParse(save).success).toBe(true);
  });

  it("keeps a start time typed with no date", () => {
    expect(leadChangesOf(loaded, { ...loaded, startTime: "17:30" })).toEqual({ eventTime: "17:30", was: { eventTime: null } });
  });
});

describe("the Details fields", () => {
  function mount(answer: (body: Record<string, unknown>) => Response | Promise<Response>, { fields = ["location", "guestCount"], of = lead } = {}) {
    const asked: Record<string, unknown>[] = [];
    const current = { lead: of };
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const path = String(input);
      if (path === `/api/leads/${leadId}`) {
        if (init?.method !== "PUT") return Response.json(current.lead);
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        asked.push(body);
        return answer(body);
      }
      if (path.startsWith("/api/venues")) return Response.json(venues);
      return Response.json([]);
    });
    const onError = vi.fn();
    const router = createMemoryRouter([{ path: "/", element: (
      <FieldsEditor block={{ id: "fields", type: "fields", title: "Details", fields, schedule: false } as never} context={context} document={context.document}
        editable onChange={() => undefined} onError={onError} onEventSaved={async () => undefined} pictureUrls={{}} onPictures={() => undefined} customAllowed />
    ) }]);
    render(<QueryClientProvider client={queryClient}><TestAuth role="admin"><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
    return { asked, onError, current };
  }
  afterEach(() => queryClient.clear());

  it("take a picked venue's address along with it", async () => {
    const { asked } = mount((body) => Response.json({ ...lead, ...body }));
    await screen.findByLabelText("Address");
    await choose(userEvent.setup(), screen.getByRole("combobox", { name: "Venue" }), "Synthetic Loft");
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]).toEqual({ venueId: venues[1].id, location: "2 Loft Ave", was: { venueId: venues[0].id, location: "1 Hall St" } });
  });

  it("show the lead as it is now when the value was changed elsewhere meanwhile", async () => {
    const { asked, onError, current } = mount(() => Response.json({ error: { code: "STALE", message: "This lead changed.", requestId: "a0000000-0000-4000-8000-00000000000d" } }, { status: 409 }));
    const guests = await screen.findByLabelText("# of Guests");
    current.lead = { ...lead, guestCount: 140 };
    fireEvent.change(guests, { target: { value: "120" } });
    fireEvent.blur(guests);
    await waitFor(() => expect(screen.getByLabelText("# of Guests")).toHaveValue(140));
    expect(asked).toEqual([{ guestCount: 120, was: { guestCount: 80 } }]);
    expect(onError).toHaveBeenLastCalledWith(expect.stringContaining("your change wasn't saved"));
  });

  // Leaving a field by a tap on what is under it starts the save in the middle
  // of the tap: a part that came or went would move the target from the finger.
  it("keep every part in its place while a change saves, with nothing to press in them", async () => {
    const timed = { ...lead, eventDate: "2026-11-14", eventTime: "18:00", eventEndTime: "22:00" };
    let answer = () => {};
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    const { asked } = mount(async (body) => {
      await answered;
      return Response.json({ ...timed, ...body });
    }, { fields: ["guestCount", "time"], of: timed });
    const guests = await screen.findByLabelText("# of Guests");
    const clears = () => screen.getAllByRole("button", { name: /^Clear (Start|End) Time$/ });
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    expect(clears()).toHaveLength(2);
    fireEvent.change(guests, { target: { value: "120" } });
    fireEvent.blur(guests);
    expect(status).toHaveTextContent("Saving to the event…");
    expect(clears()).toHaveLength(2);
    for (const clear of clears()) expect(clear).toBeDisabled();
    answer();
    await waitFor(() => expect(status).toBeEmptyDOMElement());
    for (const clear of clears()) expect(clear).toBeEnabled();
    expect(asked).toEqual([{ guestCount: 120, was: { guestCount: 80 } }]);
  });
});
