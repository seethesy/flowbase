import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { Mark, PhotoMarkup, PhotoMarkupInput } from "../../shared/photo-markup";
import type { Photo } from "../../shared/photos";
import { STALE_CODE } from "../../shared/schema-primitives";
import { queryClient } from "../../src/app/queryClient";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { PhotosCard } from "../../src/features/documents/photos-card";
import { TestAuth } from "../auth-provider";

// The viewer that opens from the Photos card, with a stand-in for the drawing
// library: a scene the test draws in by hand, as the library would from a pointer.
type Drawn = Mark & { version: number; isDeleted: boolean; locked: boolean };
const canvas = vi.hoisted(() => ({
  elements: [] as Drawn[],
  state: {} as Record<string, unknown>,
  tell: () => {},
  exported: [] as string[][],
}));
vi.mock("@excalidraw/excalidraw", async () => {
  const { useEffect } = await import("react");
  const SVG = "http://www.w3.org/2000/svg";
  return {
    CaptureUpdateAction: { NEVER: "NEVER" },
    FONT_FAMILY: { Helvetica: 2 },
    Excalidraw: ({ initialData, excalidrawAPI, onChange }: {
      initialData: { elements: Drawn[]; appState: Record<string, unknown> };
      excalidrawAPI: (api: unknown) => void;
      onChange: (elements: Drawn[], state: unknown) => void;
    }) => {
      useEffect(() => {
        canvas.elements = initialData.elements.map((element) => ({ ...element, version: 1, isDeleted: false }));
        canvas.state = { cursorButton: "up", selectedElementIds: {}, offsetLeft: 0, offsetTop: 0, activeTool: { type: "selection", locked: false }, ...initialData.appState };
        canvas.tell = () => onChange(canvas.elements, canvas.state);
        excalidrawAPI({
          getSceneElements: () => canvas.elements.filter((element) => !element.isDeleted),
          getAppState: () => canvas.state,
          setActiveTool: (activeTool: unknown) => { canvas.state = { ...canvas.state, activeTool }; },
          updateScene: ({ elements, appState }: { elements?: Drawn[]; appState?: Record<string, unknown> }) => {
            if (elements) canvas.elements = [...elements];
            canvas.state = { ...canvas.state, ...appState };
            canvas.tell();
          },
        });
        canvas.tell();
      }, [initialData, excalidrawAPI, onChange]);
      return <canvas data-testid="canvas" />;
    },
    restoreElements: (marks: Mark[]) => marks,
    getCommonBounds: () => [10, 20, 30, 40],
    exportToSvg: ({ elements }: { elements: Mark[] }) => {
      canvas.exported.push(elements.map(({ id }) => id));
      return Promise.resolve(document.createElementNS(SVG, "svg"));
    },
  };
});

const stroke = (id: string, more: Partial<Drawn> = {}): Drawn => ({
  id, type: "freedraw", version: 1, isDeleted: false, locked: false, x: 12.34567, y: 20, width: 30, height: 30, points: [[0, 0], [1.23456, 2]], ...more,
});
const label = (id: string, text: string) => stroke(id, { type: "text", text, angle: 0, strokeColor: "#e03131" });
const draw = (element: Drawn) => act(async () => {
  canvas.elements = [...canvas.elements, element];
  canvas.tell();
});

const photo = (n: number, more: Partial<Photo> = {}): Photo => {
  const id = `71000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  return {
    id, attachmentId: id, title: `Shelf ${n}`, label: `Shelf ${n}`, fileName: `shelf-${n}.jpg`, recordType: "document", recordId: id, area: "bar",
    folderId: null, eventId: null, eventTitle: null, tags: [], date: "2026-12-14", uploadedBy: null, uploaderName: "Avery Example", createdAt: "2026-12-14T15:00:00.000Z",
    urls: { thumb: `https://files.example/${n}/thumb.jpg`, display: `https://files.example/${n}/display.jpg` }, urlsExpireAt: new Date(Date.now() + 5 * 60_000).toISOString(), markedUpAt: null, ...more,
  };
};
const FIRST = "2026-12-14T16:00:00.000Z";
const SECOND = "2026-12-14T17:00:00.000Z";
let photos: Photo[];
let layers: Map<string, PhotoMarkup>;
let saves: PhotoMarkupInput[];
let clash: string | null;
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  photos = [photo(3), photo(2, { markedUpAt: FIRST }), photo(1)];
  layers = new Map([[photos[1].id, { marks: [label("note", "Restock rail vodka")], updatedAt: FIRST }]]);
  saves = [];
  clash = null;
  canvas.exported = [];
  // The stage is 1000 by 500, so a photo of 1600 by 800 fits it exactly.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const { pathname } = new URL(String(input), "https://app.example");
    const [, , , id, action] = pathname.split("/");
    if (action === "markup" && init?.method === "PUT") {
      if (clash) return Response.json({ error: { code: STALE_CODE, message: clash, requestId: "a0000000-0000-4000-8000-00000000000d" } }, { status: 409 });
      const change = JSON.parse(String(init.body)) as PhotoMarkupInput;
      saves.push(change);
      const markedUpAt = change.marks.length ? SECOND : null;
      layers.set(id, { marks: change.marks, updatedAt: markedUpAt });
      photos = photos.map((entry) => (entry.id === id ? { ...entry, markedUpAt } : entry));
      return Response.json(photos.find((entry) => entry.id === id));
    }
    if (action === "markup") return Response.json(layers.get(id) ?? { marks: [], updatedAt: null });
    if (init?.method === "PATCH") {
      const { label: title } = JSON.parse(String(init.body)) as { label: string };
      photos = photos.map((entry) => (entry.id === id ? { ...entry, title, label: title } : entry));
      return Response.json(photos.find((entry) => entry.id === id));
    }
    if (action === "archive") {
      photos = photos.filter((entry) => entry.id !== id);
      return Response.json({ id, restored: false });
    }
    return Response.json(photos, { headers: { "X-Has-More": "false", "X-Total-Count": String(photos.length) } });
  });
});

const open = async (n: number, role?: Role) => {
  const router = createMemoryRouter([{ path: "*", element: <TestAuth role={role}><PhotosCard area="bar" /><ConfirmHost /></TestAuth> }], { initialEntries: ["/inventory/bar"] });
  render(<RouterProvider router={router} />);
  const thumbnail = await screen.findByRole("button", { name: new RegExp(`^Open Shelf ${n}`) });
  await userEvent.click(thumbnail);
  await loaded(n);
  return thumbnail;
};
// The browser has the photo: its own size becomes known.
const loaded = async (n: number) => {
  const image = viewer().querySelector(`img[src="https://files.example/${n}/display.jpg"]`)!;
  Object.defineProperties(image, { naturalWidth: { value: 1600 }, naturalHeight: { value: 800 } });
  await act(async () => { fireEvent.load(image); });
};
const viewer = () => screen.getByRole("dialog");
const button = (name: string) => within(viewer()).getByRole("button", { name });
const zoomLevel = () => within(viewer()).getByRole("status", { name: "Zoom Level" }).textContent;
const shown = () => viewer().querySelector<HTMLElement>(".photo-viewer__photo")!.style;
const markup = () => within(viewer()).queryByRole("img", { name: /^Markup/ });

describe("the photo viewer", () => {
  it("shows what the photo is, where it stands and who added it, and steps with the arrows and the keys", async () => {
    await open(3);
    expect(viewer()).toHaveTextContent("Shelf 3 · Dec 14, 2026 · Avery Example");
    expect(viewer()).toHaveTextContent("1 of 3");
    await userEvent.click(button("Next Photo"));
    expect(viewer()).toHaveTextContent("2 of 3");
    await userEvent.keyboard("{ArrowRight}");
    expect(within(viewer()).getByRole("heading")).toHaveTextContent("Shelf 1");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(viewer()).toHaveTextContent("1 of 3");
  });

  it("closes on Escape and gives the thumbnail the keyboard back", async () => {
    const thumbnail = await open(1);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(thumbnail).toHaveFocus());
  });

  it("holds the photo's place with its thumbnail until the photo is in", async () => {
    render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <TestAuth><PhotosCard area="bar" /></TestAuth> }])} />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Shelf 3" }));
    const small = viewer().querySelector('img[src="https://files.example/3/thumb.jpg"]')!;
    Object.defineProperties(small, { naturalWidth: { value: 320 }, naturalHeight: { value: 160 } });
    await act(async () => { fireEvent.load(small); });
    expect([shown().width, shown().height]).toEqual(["1000px", "500px"]);
    expect(button("Mark Up")).toBeDisabled();
    await loaded(3);
    expect(viewer().querySelector('img[src="https://files.example/3/thumb.jpg"]')).toBeNull();
    expect([shown().width, shown().height]).toEqual(["1000px", "500px"]);
    expect(button("Mark Up")).toBeEnabled();
  });

  it("zooms with the buttons, the keys, the wheel and two fingers, and drags a zoomed photo", async () => {
    await open(3);
    const stage = viewer().querySelector(".photo-viewer__stage")!;
    expect(zoomLevel()).toBe("100%");
    expect(button("Zoom Out")).toBeDisabled();
    await userEvent.click(button("Zoom in"));
    expect(zoomLevel()).toBe("150%");
    await userEvent.keyboard("+++");
    expect(zoomLevel()).toBe("400%");
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 500, clientY: 200, button: 0 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 600, clientY: 250 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    expect([shown().left, shown().top]).toEqual(["-1400px", "-700px"]);
    await userEvent.click(button("Fit"));
    expect(zoomLevel()).toBe("100%");
    fireEvent.wheel(stage, { deltaY: -100, clientX: 0, clientY: 0 });
    expect(zoomLevel()).toBe("122%");
    expect([shown().left, shown().top]).toEqual(["0px", "0px"]);
    await userEvent.keyboard("0");
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 400, clientY: 200, button: 0 });
    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 500, clientY: 200, button: 0 });
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 600, clientY: 200 });
    expect(zoomLevel()).toBe("200%");
    // Another photo starts as a whole.
    await userEvent.click(button("Next Photo"));
    expect(zoomLevel()).toBe("100%");
  });

  it("changes the label from More", async () => {
    await open(3);
    await userEvent.click(within(viewer()).getByRole("combobox", { name: "More" }));
    await userEvent.click(screen.getByRole("option", { name: "Edit Details" }));
    const details = screen.getByRole("dialog", { name: "Edit Details" });
    await userEvent.clear(within(details).getByLabelText("Label"));
    // The arrow keys are the field's here, not the viewer's.
    await userEvent.type(within(details).getByLabelText("Label"), "Keg rom{ArrowLeft}o");
    await userEvent.click(within(details).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(viewer()).getByRole("heading")).toHaveTextContent("Keg room"));
  });

  it("removes a photo after asking", async () => {
    await open(3);
    await userEvent.click(button("Remove"));
    const question = await screen.findByRole("alertdialog");
    expect(question).toHaveTextContent("Remove this photo?");
    await userEvent.click(within(question).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Open Shelf 3" })).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows saved markup over the photo, and the photo without it on Show Original", async () => {
    await open(2);
    expect(await within(viewer()).findByRole("img", { name: "Markup: Restock rail vodka" })).toBeVisible();
    expect(canvas.exported).toEqual([["note"]]);
    expect(viewer()).toHaveTextContent("Marked Up");
    await userEvent.click(button("Show Original"));
    expect(button("Show Original")).toHaveAttribute("aria-pressed", "true");
    expect(markup()).toBeNull();
    await userEvent.click(button("Show Original"));
    expect(markup()).not.toBeNull();
    await userEvent.click(button("Next Photo"));
    expect(within(viewer()).queryByText("Marked Up")).toBeNull();
  });

  it("shows a person who may not edit the photo and its markup, without the ways to change them", async () => {
    await open(2, "staff");
    expect(await within(viewer()).findByRole("img", { name: "Markup: Restock rail vodka" })).toBeVisible();
    for (const name of ["Mark Up", "Remove", "Clear Markup"]) expect(within(viewer()).queryByRole("button", { name })).toBeNull();
  });
});

describe("marking up", () => {
  const mark = async (n: number) => {
    await open(n);
    await waitFor(() => expect(button("Mark Up")).toBeEnabled());
    await userEvent.click(button("Mark Up"));
    await waitFor(() => expect(button("Pen")).toBeEnabled());
  };

  it("saves what was drawn as a layer of its own and shows it", async () => {
    await mark(3);
    expect(within(viewer()).getByRole("heading")).toHaveTextContent("Marking Up · Shelf 3");
    expect(button("Pen")).toHaveAttribute("aria-pressed", "true");
    expect(canvas.state).toMatchObject({ activeTool: { type: "freedraw", locked: true }, currentItemStrokeColor: "#e03131" });
    await draw(stroke("one"));
    await userEvent.click(button("Arrow"));
    expect(canvas.state).toMatchObject({ activeTool: { type: "arrow", locked: true } });
    await draw(stroke("two", { type: "arrow" }));
    await userEvent.click(button("Save Markup"));
    expect(await within(viewer()).findByRole("img", { name: "Markup" })).toBeVisible();
    expect(saves).toEqual([{ marks: [expect.objectContaining({ id: "one", x: 12.346, points: [[0, 0], [1.235, 2]] }), expect.objectContaining({ id: "two", type: "arrow" })], updatedAt: null }]);
    expect(viewer()).toHaveTextContent("Marked Up");
    expect(screen.getByText("Shelf 3", { selector: ".photo-viewer__title" })).toBeInTheDocument();
    await userEvent.click(button("Close"));
    expect(await screen.findByRole("button", { name: "Open Shelf 3, Marked Up" })).toHaveTextContent("Marked Up");
  });

  it("goes on from the saved markup, and takes back the last step with Undo", async () => {
    await mark(2);
    expect(canvas.elements.map(({ id }) => id)).toEqual(["note"]);
    expect(button("Undo")).toBeDisabled();
    await draw(stroke("one"));
    await draw(stroke("two"));
    await userEvent.click(button("Undo"));
    expect(canvas.elements.map(({ id }) => id)).toEqual(["note", "one"]);
    await act(async () => { fireEvent.keyDown(viewer(), { key: "z", ctrlKey: true }); });
    expect(canvas.elements.map(({ id }) => id)).toEqual(["note"]);
    expect(button("Undo")).toBeDisabled();
    await draw(stroke("three"));
    await userEvent.click(button("Save Markup"));
    await waitFor(() => expect(saves.map(({ marks, updatedAt }) => [marks.map(({ id }) => id), updatedAt])).toEqual([[["note", "three"], FIRST]]));
  });

  it("leaves a stroke out of the history until it is finished, and an arrow without a length out of the drawing", async () => {
    await mark(3);
    canvas.state = { ...canvas.state, cursorButton: "down" };
    await draw(stroke("one"));
    expect(button("Undo")).toBeDisabled();
    canvas.state = { ...canvas.state, cursorButton: "up" };
    await act(async () => canvas.tell());
    expect(button("Undo")).toBeEnabled();
    const arrow = stroke("point", { type: "arrow" });
    canvas.state = { ...canvas.state, multiElement: arrow };
    await draw(arrow);
    expect(canvas.elements.map(({ id }) => id)).toEqual(["one"]);
  });

  it("asks before unsaved strokes are dropped, and leaves the saved markup as it was", async () => {
    await mark(2);
    await draw(stroke("one"));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep Editing" }));
    expect(screen.getByTestId("canvas")).toBeInTheDocument();
    await userEvent.click(button("Cancel"));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByTestId("canvas")).toBeNull());
    expect(markup()).toHaveAccessibleName("Markup: Restock rail vodka");
    expect(saves).toEqual([]);
    // With nothing drawn, Cancel just ends it.
    await userEvent.click(button("Mark Up"));
    await screen.findByTestId("canvas");
    await userEvent.click(button("Cancel"));
    await waitFor(() => expect(screen.queryByTestId("canvas")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("tells the second person to save about the first, keeps their drawing, and loads the current markup on request", async () => {
    await mark(2);
    await draw(stroke("mine"));
    clash = "Jo Example changed this photo's markup since you opened it, so yours wasn't saved.";
    layers.set(photos[1].id, { marks: [label("theirs", "Count again")], updatedAt: SECOND });
    await userEvent.click(button("Save Markup"));
    expect(await within(viewer()).findByRole("alert")).toHaveTextContent(clash);
    expect(canvas.elements.map(({ id }) => id)).toEqual(["note", "mine"]);
    await userEvent.click(button("Load Current Markup"));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(canvas.elements.map(({ id }) => id)).toEqual(["theirs"]));
    clash = null;
    await draw(stroke("again"));
    await userEvent.click(button("Save Markup"));
    await waitFor(() => expect(saves.map(({ updatedAt }) => updatedAt)).toEqual([SECOND]));
  });

  it("clears the markup after asking", async () => {
    await mark(2);
    await userEvent.click(button("Clear Markup"));
    const question = await screen.findByRole("alertdialog");
    expect(question).toHaveTextContent("The photo itself stays as it is.");
    await userEvent.click(within(question).getByRole("button", { name: "Clear Markup" }));
    await waitFor(() => expect(saves).toEqual([{ marks: [], updatedAt: FIRST }]));
    await waitFor(() => expect(within(viewer()).queryByText("Marked Up")).toBeNull());
    await userEvent.click(button("Mark Up"));
    await screen.findByTestId("canvas");
    expect(within(viewer()).queryByRole("button", { name: "Clear Markup" })).toBeNull();
  });

  it("zooms the photo under the drawing with two fingers, which then leave no arrow behind", async () => {
    await mark(3);
    await userEvent.click(button("Arrow"));
    const surface = screen.getByTestId("canvas");
    const finger = (pointerId: number, clientX: number) => ({ pointerId, clientX, clientY: 250, pointerType: "touch", isPrimary: pointerId === 1, button: 0 });
    fireEvent.pointerDown(surface, finger(1, 400));
    fireEvent.pointerMove(surface, finger(1, 420));
    expect(shown().width).toBe("1000px");
    const begun = stroke("begun", { type: "arrow" });
    canvas.state = { ...canvas.state, newElement: begun, cursorButton: "down" };
    await draw(begun);
    fireEvent.pointerDown(surface, finger(2, 520));
    expect(canvas.elements).toEqual([]);
    fireEvent.pointerMove(surface, finger(2, 620));
    expect(shown().width).toBe("2000px");
    fireEvent.pointerUp(surface, finger(1, 420));
    fireEvent.pointerUp(surface, finger(2, 620));
    // The canvas went along with the photo.
    expect((canvas.state.zoom as { value: number }).value).toBe(2);
  });

  it("keeps labels movable with the Text tool alone", async () => {
    await mark(2);
    const held = () => canvas.elements.map(({ id, locked }) => [id, locked]);
    await draw(stroke("one"));
    expect(held()).toEqual([["note", true], ["one", false]]);
    await userEvent.click(button("Text"));
    expect(held()).toEqual([["note", false], ["one", true]]);
    await userEvent.click(button("Pen"));
    expect(held()).toEqual([["note", true], ["one", true]]);
  });
});
