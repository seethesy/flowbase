import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestAuth } from "../auth-provider";
import { ActionBar } from "../../src/features/home/action-bar";
import { startRecorder } from "../../src/features/home/voice-capture";
import { fieldName, insertText, textTarget } from "../../src/features/home/insert-text";
import { RichTextEditor } from "../../src/components/rich-text/RichTextEditor";
import type { RichTextDoc } from "../../src/components/rich-text/extensions";

// Dictate on the action bar: record, check the transcript, then insert it
// into the field or copy it. The microphone and the speech-to-text endpoint
// are mocked, and Dictate is switched on except where a test turns it off.
// Invented speech only.
const dictateSwitch = vi.hoisted(() => ({ on: true }));
vi.mock("../../src/features/home/dictate-switch", () => ({
  get DICTATE_ON() {
    return dictateSwitch.on;
  },
}));
const SPOKEN = "Check the west entrance before the truck arrives.";

let tracks: { stop: ReturnType<typeof vi.fn> }[];
let recorders: FakeRecorder[];
class FakeRecorder {
  static isTypeSupported = (type: string) => type.startsWith("audio/webm");
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: ((event: Event) => void) | null = null;
  constructor(_stream: unknown, options: { mimeType: string }) {
    this.mimeType = options.mimeType;
    recorders.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4])], { type: this.mimeType }) });
    this.onstop?.(new Event("stop"));
  }
}

let getUserMedia: ReturnType<typeof vi.fn>;
let answer: () => Response;
let transcribeCalls: number;
beforeEach(() => {
  tracks = [];
  recorders = [];
  transcribeCalls = 0;
  answer = () => Response.json({ text: SPOKEN, seconds: 3 });
  getUserMedia = vi.fn(async () => {
    const track = { stop: vi.fn() };
    tracks.push(track);
    return { getTracks: () => [track] };
  });
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input);
    if (path.startsWith("/api/transcribe")) {
      transcribeCalls++;
      return answer();
    }
    if (path.startsWith("/api/home/action-bar-pin")) return Response.json(null);
    return Response.json({});
  });
});
afterEach(() => {
  dictateSwitch.on = true;
  Reflect.deleteProperty(navigator, "mediaDevices");
  Reflect.deleteProperty(navigator, "onLine");
  vi.useRealTimers();
});

function Notes() {
  const [value, setValue] = useState("Load-in at 3.");
  const [dirty, setDirty] = useState(false);
  return (
    <form>
      <label>
        Planning notes
        <textarea value={value} onChange={(event) => {
          setValue(event.target.value);
          setDirty(true);
        }} />
      </label>
      {dirty && <p>Unsaved changes</p>}
    </form>
  );
}

function mount() {
  return render(
    <TestAuth>
      <MemoryRouter>
        <Notes />
        <ActionBar />
      </MemoryRouter>
    </TestAuth>,
  );
}
const dictate = () => screen.getByRole("button", { name: "Dictate" });
const notes = () => screen.getByRole("textbox", { name: /Planning notes/ }) as HTMLTextAreaElement;
// A mouse press: focus stays in the field.
const press = (element: HTMLElement) => fireEvent.click(element, { detail: 1 });

async function record() {
  press(dictate());
  await screen.findByRole("button", { name: "Stop" });
  press(screen.getByRole("button", { name: "Stop" }));
  return screen.findByRole("textbox", { name: "Transcript" });
}

const slots = () => [...screen.getByRole("toolbar", { name: "Quick actions" }).querySelectorAll("[data-bar-slot]")].map((button) => button.getAttribute("data-bar-slot"));
const dividers = () => screen.getByRole("toolbar", { name: "Quick actions" }).querySelectorAll(".action-bar__divider").length;

describe("the Dictate switch", () => {
  it("is off in the app", async () => {
    const actual = await vi.importActual<typeof import("../../src/features/home/dictate-switch")>("../../src/features/home/dictate-switch");
    expect(actual.DICTATE_ON).toBe(false);
  });

  it("off, the bar has no Dictate and closes the gap, and on, the button is back and records", async () => {
    dictateSwitch.on = false;
    const { unmount } = mount();
    expect(slots()).toEqual(["taskify", "taskify-menu", "pin", "collapse"]);
    expect(dividers()).toBe(2);
    unmount();
    dictateSwitch.on = true;
    mount();
    expect(slots()).toEqual(["taskify", "taskify-menu", "dictate", "pin", "collapse"]);
    expect(dividers()).toBe(3);
    expect(await record()).toHaveValue(SPOKEN);
  });
});

describe("Dictate", () => {
  it("comes after Taskify on the bar, and is not drawn where the browser can't record", () => {
    const { unmount } = mount();
    expect(slots()).toEqual(["taskify", "taskify-menu", "dictate", "pin", "collapse"]);
    unmount();
    vi.stubGlobal("MediaRecorder", undefined);
    mount();
    expect(screen.queryByRole("button", { name: "Dictate" })).toBeNull();
  });

  it("puts the edited transcript at the cursor of the field that had focus, as an unsaved change", async () => {
    mount();
    const box = notes();
    box.focus();
    box.setSelectionRange(8, 8);
    const transcript = await record();
    expect(transcript).toHaveValue(SPOKEN);
    expect(screen.getByText("Into: Planning notes")).toBeInTheDocument();
    fireEvent.change(transcript, { target: { value: "Bring the ramp" } });
    press(screen.getByRole("button", { name: "Insert" }));
    expect(box.value).toBe("Load-in Bring the ramp at 3.");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Transcript" })).toBeNull();
  });

  it("inserts nothing on Discard, and Esc closes the panel too", async () => {
    mount();
    notes().focus();
    await record();
    press(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("textbox", { name: "Transcript" })).toBeNull();
    expect(notes().value).toBe("Load-in at 3.");
    await record();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Transcript" })).toBeNull();
    expect(notes().value).toBe("Load-in at 3.");
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });

  it("stops recording by itself at one minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance", "Date"] });
    mount();
    notes().focus();
    press(dictate());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByText("0:30 of 1:00")).toBeInTheDocument();
    expect(recorders[0].state).toBe("recording");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_500);
    });
    expect(recorders[0].state).toBe("inactive");
    vi.useRealTimers();
    expect(await screen.findByRole("textbox", { name: "Transcript" })).toHaveValue(SPOKEN);
    expect(transcribeCalls).toBe(1);
  });

  it("offers Copy with no field in focus, and the text reaches the clipboard", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    mount();
    (document.activeElement as HTMLElement | null)?.blur();
    await record();
    expect(screen.queryByRole("button", { name: "Insert" })).toBeNull();
    press(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(SPOKEN));
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("holds no audio once the transcript arrives and writes nothing to local storage or IndexedDB", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const open = vi.fn();
    vi.stubGlobal("indexedDB", { open });
    const objectUrl = vi.fn();
    URL.createObjectURL = objectUrl;
    mount();
    notes().focus();
    await record();
    expect(setItem).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(objectUrl).not.toHaveBeenCalled();
    // The microphone is released.
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it("with the microphone refused, says how to allow it and sends nothing", async () => {
    getUserMedia.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    mount();
    press(dictate());
    expect(await screen.findByRole("alert")).toHaveTextContent("The microphone is blocked. Allow it");
    expect(screen.getByRole("button", { name: "Again" })).toBeInTheDocument();
    expect(transcribeCalls).toBe(0);
  });

  it("says when nothing was heard, when the service fails and when over the limit, with Again", async () => {
    mount();
    answer = () => Response.json({ text: "", seconds: 2 });
    press(dictate());
    press(await screen.findByRole("button", { name: "Stop" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Didn't catch that. Try again.");
    answer = () => Response.json({ error: { code: "TRANSCRIPTION_FAILED", message: "x", requestId: "5f000000-0000-4000-8000-000000000001" } }, { status: 502 });
    press(screen.getByRole("button", { name: "Again" }));
    press(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't transcribe. Try again."));
    answer = () => Response.json({ error: { code: "RATE_LIMITED", message: "x", requestId: "5f000000-0000-4000-8000-000000000001" } }, { status: 429 });
    press(screen.getByRole("button", { name: "Again" }));
    press(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Wait a little and try again."));
  });

  it("is disabled without a connection", () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    mount();
    const button = screen.getByRole("button", { name: "Needs a connection" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    press(button);
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe("the recorder", () => {
  it("hands the clip over once and keeps no chunks", async () => {
    const recorder = await startRecorder("audio/webm;codecs=opus");
    const clip = await recorder.stop();
    expect(clip.blob.size).toBeGreaterThan(0);
    expect(clip.blob.type).toBe("audio/webm;codecs=opus");
    expect(recorder.held()).toBe(0);
    expect(tracks[0].stop).toHaveBeenCalled();
  });
});

describe("the target field", () => {
  it("names the field by its label, aria-label or placeholder, and skips fields text can't go into", () => {
    document.body.innerHTML = `
      <label for="a">Planning notes <span>*</span></label><input id="a" />
      <input id="b" aria-label="Venue name" />
      <input id="c" placeholder="Add a note" />
      <input id="d" type="date" />
      <textarea id="e" readonly></textarea>`;
    const byId = (id: string) => document.getElementById(id) as HTMLElement;
    expect(fieldName(byId("a"))).toBe("Planning notes");
    expect(fieldName(byId("b"))).toBe("Venue name");
    expect(fieldName(byId("c"))).toBe("Add a note");
    expect(textTarget(byId("d"))).toBeNull();
    expect(textTarget(byId("e"))).toBeNull();
    document.body.innerHTML = "";
  });
});

describe("insert into the rich-text editor", () => {
  it("types the text at the cursor and keeps the formatting around it", () => {
    let saved: RichTextDoc | null = null;
    const value: RichTextDoc = {
      type: "doc",
      content: [{ type: "paragraph", content: [
        { type: "text", marks: [{ type: "bold" }], text: "Menu:" },
        { type: "text", text: " three courses" },
      ] }],
    };
    render(<RichTextEditor label="Event notes" value={value} onChange={(next) => { saved = next; }} />);
    const dom = screen.getByRole("textbox", { name: "Event notes" });
    const target = textTarget(dom);
    expect(target?.kind).toBe("rich");
    expect(target?.name).toBe("Event notes");
    if (target?.kind !== "rich") return;
    // The cursor after "three".
    target.editor.commands.setTextSelection(1 + "Menu: three".length);
    expect(insertText(target, "plated")).toBe(true);
    expect(target.editor.getText()).toBe("Menu: three plated courses");
    const paragraph = (saved as RichTextDoc | null)?.content?.[0];
    expect(paragraph?.content?.[0]).toEqual({ type: "text", marks: [{ type: "bold" }], text: "Menu:" });
    // Undo takes the inserted words back out.
    target.editor.commands.undo();
    expect(target.editor.getText()).toBe("Menu: three courses");
  });
});
