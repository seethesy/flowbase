import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestAuth } from "../auth-provider";
import type { TaskReviewDialogProps } from "../../src/features/tasks/task-review-list";

// Taskify on the action bar: selected text or what was said becomes rows in
// the review list, every row unticked, on the pinned record. The review list
// itself is stubbed here (it has its own tests); the microphone and the
// endpoints are mocked. Invented text only.

let reviews: TaskReviewDialogProps[];
vi.mock("../../src/features/tasks/task-review-list", () => ({
  TaskReviewDialog: (props: TaskReviewDialogProps) => {
    reviews.push(props);
    return (
      <div role="dialog" aria-label="Review Tasks">
        <ul>{props.rows.map((row) => <li key={row.key}>{row.title}</li>)}</ul>
        <p>{props.note}</p>
        <button type="button" onClick={props.onClose}>Cancel</button>
      </div>
    );
  },
}));
const { ActionBar } = await import("../../src/features/home/action-bar");

const SPOKEN = "Call the florist. Next, order extra glassware. Also confirm the bar count.";
const leadId = "11111111-1111-4111-8111-111111111111";
const eventId = "22222222-2222-4222-8222-222222222222";
let pin: unknown;
let tracks: { stop: ReturnType<typeof vi.fn> }[];
let transcribeCalls: number;
let created: number;

class FakeRecorder {
  static isTypeSupported = (type: string) => type.startsWith("audio/webm");
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: ((event: Event) => void) | null = null;
  constructor(_stream: unknown, options: { mimeType: string }) {
    this.mimeType = options.mimeType;
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2])], { type: this.mimeType }) });
    this.onstop?.(new Event("stop"));
  }
}

const pinned = (kind: "lead" | "event") => ({
  name: kind === "lead" ? "Rivera wedding" : "Fall gala",
  leadId: kind === "lead" ? leadId : null,
  eventId: kind === "event" ? eventId : null,
  internal: false,
  eventTitle: null,
  proposalIds: [],
  rows: [],
});

beforeEach(() => {
  reviews = [];
  tracks = [];
  transcribeCalls = 0;
  created = 0;
  pin = null;
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => {
        const track = { stop: vi.fn() };
        tracks.push(track);
        return { getTracks: () => [track] };
      }),
    },
  });
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input);
    if (path.startsWith("/api/transcribe")) {
      transcribeCalls++;
      return Response.json({ text: SPOKEN, seconds: 4 });
    }
    if (path.startsWith("/api/tasks/many")) created++;
    if (path.startsWith("/api/home/action-bar-pin")) return Response.json(pin);
    return Response.json({});
  });
});
afterEach(() => {
  Reflect.deleteProperty(navigator, "mediaDevices");
  Reflect.deleteProperty(navigator, "onLine");
  window.getSelection()?.removeAllRanges();
});

function mount() {
  return render(
    <TestAuth>
      <MemoryRouter>
        <section aria-label="Planning notes">
          <p id="notes" style={{ whiteSpace: "pre-line" }}>{"Call the florist\nOrder glassware"}</p>
        </section>
        <ActionBar />
      </MemoryRouter>
    </TestAuth>,
  );
}
const taskify = () => document.querySelector<HTMLButtonElement>("[data-bar-slot='taskify']")!;
const press = (element: HTMLElement) => fireEvent.click(element, { detail: 1 });
function selectNotes() {
  const range = document.createRange();
  range.selectNodeContents(document.getElementById("notes")!);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}

describe("Taskify", () => {
  it("is the first button on the bar", () => {
    mount();
    const buttons = screen.getByRole("toolbar", { name: "Quick Actions" }).querySelectorAll("[data-bar-button]");
    expect(buttons[0]).toBe(taskify());
    expect(taskify()).toHaveAccessibleName("Taskify");
  });

  it("lights up with the selected lines and opens the list with one unticked row each, saying where they came from", async () => {
    mount();
    selectNotes();
    await waitFor(() => expect(taskify()).toHaveAccessibleName("Taskify 2 Selected Lines"));
    expect(taskify()).toHaveClass("is-lit");
    press(taskify());
    const dialog = await screen.findByRole("dialog", { name: "Review Tasks" });
    expect(dialog).toHaveTextContent("Call the florist");
    expect(dialog).toHaveTextContent("Made from 2 selected lines in Planning notes.");
    const review = reviews.at(-1)!;
    expect(review.mode).toBe("entry");
    expect(review.rows.map((row) => [row.title, row.ticked])).toEqual([["Call the florist", false], ["Order glassware", false]]);
    expect(review.shared.record).toBeNull();
    expect(created).toBe(0);
  });

  it("reads a selection inside a text box", async () => {
    render(
      <TestAuth>
        <MemoryRouter>
          <label>Event notes<textarea defaultValue={"Buy ice\nPack linens\nLoad the truck"} /></label>
          <ActionBar />
        </MemoryRouter>
      </TestAuth>,
    );
    const box = screen.getByRole("textbox", { name: "Event notes" }) as HTMLTextAreaElement;
    box.focus();
    box.setSelectionRange(0, "Buy ice\nPack linens".length);
    press(taskify());
    await screen.findByRole("dialog", { name: "Review Tasks" });
    expect(reviews.at(-1)!.rows.map((row) => row.title)).toEqual(["Buy ice", "Pack linens"]);
    expect(screen.getByRole("dialog")).toHaveTextContent("Made from 2 selected lines in Event notes.");
  });

  it("with a pinned event, the rows' record is that event", async () => {
    pin = pinned("event");
    mount();
    await screen.findByRole("button", { name: "Pinned: Fall gala" });
    selectNotes();
    await waitFor(() => expect(taskify()).toHaveClass("is-lit"));
    press(taskify());
    await screen.findByRole("dialog", { name: "Review Tasks" });
    expect(reviews.at(-1)!.shared.record).toEqual({ kind: "event", id: eventId, title: "Fall gala" });
  });

  it("with nothing selected opens its menu, saying where tasks go, and creates nothing", async () => {
    mount();
    press(taskify());
    const menu = await screen.findByRole("menu", { name: "Taskify" });
    expect(menu).toHaveTextContent("Tasks go to no record");
    const fromSelection = screen.getByRole("menuitem", { name: /From Selection/ });
    expect(fromSelection).toHaveAttribute("aria-disabled", "true");
    press(fromSelection);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("menuitem", { name: /Say the Tasks/ })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(created).toBe(0);
  });

  it("the arrow beside it offers Say the tasks even with text selected", async () => {
    mount();
    selectNotes();
    await waitFor(() => expect(taskify()).toHaveClass("is-lit"));
    press(document.querySelector<HTMLButtonElement>("[data-bar-slot='taskify-menu']")!);
    expect(await screen.findByRole("menuitem", { name: /From Selection/ })).not.toHaveAttribute("aria-disabled");
    expect(screen.getByRole("menuitem", { name: /Say the Tasks/ })).toBeInTheDocument();
  });
});

describe("Taskify by voice", () => {
  async function sayTasks() {
    press(taskify());
    press(await screen.findByRole("menuitem", { name: /Say the Tasks/ }));
    press(await screen.findByRole("button", { name: "Stop" }));
    return screen.findByRole("textbox", { name: "Transcript" });
  }

  it("shows the transcript with Make tasks, which makes one unticked row per task said", async () => {
    pin = pinned("lead");
    mount();
    await screen.findByRole("button", { name: "Pinned: Rivera wedding" });
    press(taskify());
    expect(await screen.findByRole("menu")).toHaveTextContent("Tasks go to Rivera wedding");
    fireEvent.keyDown(document, { key: "Escape" });
    const transcript = await sayTasks();
    expect(transcript).toHaveValue(SPOKEN);
    expect(transcribeCalls).toBe(1);
    // No audio is held once the transcript is there; the microphone is released.
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Again" })).toBeInTheDocument();
    press(screen.getByRole("button", { name: "Make Tasks" }));
    const dialog = await screen.findByRole("dialog", { name: "Review Tasks" });
    expect(dialog).toHaveTextContent("Made from what you said.");
    const review = reviews.at(-1)!;
    expect(review.rows.map((row) => [row.title, row.ticked])).toEqual([
      ["Call the florist", false], ["Order extra glassware", false], ["Confirm the bar count", false],
    ]);
    expect(review.shared.record).toEqual({ kind: "lead", id: leadId, title: "Rivera wedding" });
    expect(screen.queryByRole("textbox", { name: "Transcript" })).toBeNull();
  });

  it("makes the rows from the edited transcript", async () => {
    mount();
    const transcript = await sayTasks();
    fireEvent.change(transcript, { target: { value: "Order rentals. Friday at two." } });
    press(screen.getByRole("button", { name: "Make Tasks" }));
    await screen.findByRole("dialog", { name: "Review Tasks" });
    const [row] = reviews.at(-1)!.rows;
    expect(row.title).toBe("Order rentals");
    expect(row.due?.time).toBe("14:00");
  });

  it("Discard after recording creates nothing and opens no list", async () => {
    mount();
    await sayTasks();
    press(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("textbox", { name: "Transcript" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reviews).toHaveLength(0);
    expect(created).toBe(0);
  });
});
