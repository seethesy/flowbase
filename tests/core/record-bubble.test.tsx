import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { InsideRecordLink, RecordBubble, recordHref, recordKindOf } from "../../src/components/shared/record-bubble";
import { FieldValue } from "../../src/components/layout-fields";
import { TestAuth } from "../auth-provider";

// One record bubble for every clickable record.
const id = "e0000000-0000-4000-8000-000000000001";

describe("recordHref", () => {
  it("opens each kind's own page", () => {
    expect(recordHref("event", id)).toBe(`/events/${id}`);
    expect(recordHref("client", id)).toBe(`/clients/${id}`);
    expect(recordHref("venue", id)).toBe(`/venues/${id}`);
    // A person opens their staff page.
    expect(recordHref("person", id)).toBe(`/staff/${id}`);
    expect(recordHref("proposal", id)).toBe(`/proposals/${id}`);
    expect(recordHref("invoice", id)).toBe(`/sales/invoices/${id}`);
    expect(recordHref("document", id)).toBe(`/documents/${id}`);
    expect(recordHref("task", id)).toBe(`/tasks/${id}`);
    expect(recordHref("lead", id)).toBe(`/leads/${id}`);
    expect(recordHref("item", id)).toBe(`/inventory/${id}`);
  });
  it("reads a registry link's kind from its route", () => {
    expect(recordKindOf(`/clients/${id}`)).toBe("client");
    expect(recordKindOf(`/venues/${id}`)).toBe("venue");
    expect(recordKindOf(`/events/${id}`)).toBe("event");
    expect(recordKindOf(`/events/${id}/beo/${id}`)).toBe("beo");
    expect(recordKindOf(`/sales/invoices/${id}`)).toBe("invoice");
  });
});

describe("RecordBubble", () => {
  it("is a link to the record with its type's icon, and the name inside", () => {
    render(<MemoryRouter><RecordBubble kind="client" id={id}>Harbor Tech</RecordBubble></MemoryRouter>);
    const link = screen.getByRole("link", { name: "Harbor Tech" });
    expect(link).toHaveAttribute("href", `/clients/${id}`);
    expect(link).toHaveClass("record-bubble");
    expect(link).toHaveAttribute("data-record-kind", "client");
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
  it("keeps its look but isn't a second link inside a row's own link", () => {
    render(<MemoryRouter><a href="#row"><InsideRecordLink><RecordBubble kind="event" id={id}>Fall gala</RecordBubble></InsideRecordLink></a></MemoryRouter>);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("Fall gala").closest(".record-bubble")?.tagName).toBe("SPAN");
  });
  it("gives the full name of a word too long for a line, and no title to a name that wraps between its words", () => {
    const word = "Harborview".repeat(5);
    render(<MemoryRouter><RecordBubble kind="event" id={id}>{word}</RecordBubble><RecordBubble kind="event" id={id}>Harborview Autumn Fundraiser Dinner and Auction</RecordBubble></MemoryRouter>);
    expect(screen.getByRole("link", { name: word })).toHaveAttribute("title", word);
    expect(screen.getByRole("link", { name: /Fundraiser/ })).not.toHaveAttribute("title");
  });
});

describe("registry fields that link to a record", () => {
  it("render a bubble through the shared field renderer", () => {
    render(<MemoryRouter><TestAuth>
      <FieldValue source="events" field="client" row={{ client: { id, name: "Harbor Tech" } }} />
    </TestAuth></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Harbor Tech" })).toHaveAttribute("href", `/clients/${id}`);
    expect(screen.getByRole("link", { name: "Harbor Tech" })).toHaveClass("record-bubble");
  });
  it("show a person given as a record as a person bubble", () => {
    render(<MemoryRouter><TestAuth>
      <FieldValue source="tasks" field="assignees" row={{ assignees: [{ id, name: "Leo Martin" }] }} />
    </TestAuth></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Leo Martin" })).toHaveAttribute("href", `/staff/${id}`);
  });
});
