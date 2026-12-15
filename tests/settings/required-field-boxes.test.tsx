import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptyLayout } from "../../shared/layout";
import { defaultFieldBoxes } from "../../src/app/live-edit/field-card";
import FieldCardEditor from "../../src/app/live-edit/field-card-editor";
import { PageLayoutProvider, type PageLayout } from "../../src/app/live-edit/layout-context";
import { EditorProvider } from "../../src/app/live-edit/editor-context";
import { TestAuth } from "../auth-provider";

// No field box is undeletable; the Event (title) box gets the same
// Hide and Delete as any other.
describe("required field boxes", () => {
  it("shows Hide and Delete on the Event box once it is selected (mini toolbar)", async () => {
    const layout: PageLayout = { pageKey: "events.detail", record: null, saved: null, doc: emptyLayout(), editing: true, update: vi.fn(), reset: vi.fn(), dirty: false };
    render(
      <TestAuth>
        <EditorProvider>
        <PageLayoutProvider value={layout}>
          <FieldCardEditor cardKey="event-facts" source="events" row={{ title: "Synthetic Gala", guestCount: 80 }} title="Event details"
            container={defaultFieldBoxes(["title", "guestCount"])} fields={["title", "guestCount"]} />
        </PageLayoutProvider>
        </EditorProvider>
      </TestAuth>,
    );
    fireEvent.pointerDown(await screen.findByLabelText(/^Event, row 1/));
    expect(await screen.findByRole("button", { name: "Hide Event" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete Event" })).toBeTruthy();
    fireEvent.pointerDown(screen.getByLabelText(/^Guests, row 1/));
    expect(await screen.findByRole("button", { name: "Hide Guests" })).toBeTruthy();
  });
});
