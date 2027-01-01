import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { flushSync } from "react-dom";
import { CaptureUpdateAction, Excalidraw, FONT_FAMILY } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { markTypes, type Mark } from "../../../shared/photo-markup";
import { inks, labelPlates, PLATE_RADIUS, type Ink, type Plate } from "./photo-labels";
import type { DrawingAt } from "./photo-zoom";

// The drawing over a photo while it is being marked up. Excalidraw (MIT) loads only
// here and in photo-drawing-svg.ts, on demand from the photo viewer, so it stays out
// of the main bundle. Of it only the canvas is used, transparent over the photo:
// the tools, the colors, Undo and the zoom are the viewer's own, so its menus are
// hidden (photo-viewer.css) and its keyboard shortcuts don't reach it.

export type Tool = "pen" | "arrow" | "text";
const canvasTools = { pen: "freedraw", arrow: "arrow", text: "text" } as const;

// What the viewer asks of the drawing.
export type Drawing = {
  // The marks as they are now, and whether they differ from the ones it started with.
  // A label still being typed is finished first.
  read: () => { marks: Mark[]; changed: boolean };
  // Takes back the last thing drawn, moved, written or removed.
  undo: () => void;
};

// The few members of Excalidraw's elements, state and imperative API used here.
type Element = { id: string; type: string; version: number; isDeleted: boolean; locked: boolean; x: number; y: number; width: number; height: number };
type State = DrawingState & { offsetLeft: number; offsetTop: number; activeTool: { type: string; locked: boolean }; selectedElementIds: Record<string, true> };
type DrawingState = {
  scrollX: number; scrollY: number; zoom: { value: number };
  cursorButton: "up" | "down";
  newElement: Element | null; multiElement: Element | null; editingTextElement: Element | null; resizingElement: Element | null;
  selectedElementsAreBeingDragged: boolean;
};
type Api = {
  getSceneElements: () => readonly Element[];
  getAppState: () => State;
  setActiveTool: (tool: { type: string; locked: boolean }) => void;
  updateScene: (scene: { elements?: readonly Element[]; appState?: Record<string, unknown>; captureUpdate: unknown }) => void;
};
// This drawing keeps its own history.
const captureUpdate = CaptureUpdateAction.NEVER;

// The pen and the arrows are as thick as each other, and a label is readable with
// the whole photo on view.
const PEN_WIDTH = 1.5;
const ARROW_WIDTH = 6;
const LABEL_SIZE = 36;
const style = (tool: Tool, ink: Ink) => ({
  currentItemStrokeColor: inks[ink],
  currentItemStrokeWidth: tool === "pen" ? PEN_WIDTH : ARROW_WIDTH,
});
const fixedStyle = {
  currentItemRoughness: 0,
  currentItemOpacity: 100,
  currentItemStrokeStyle: "solid",
  currentItemBackgroundColor: "transparent",
  currentItemStartArrowhead: null,
  currentItemEndArrowhead: "arrow",
  currentItemArrowType: "sharp",
  // A font of the device: none is fetched.
  currentItemFontFamily: FONT_FAMILY.Helvetica,
  currentItemFontSize: LABEL_SIZE,
  currentItemTextAlign: "left",
};

// Strokes and arrows stay where they were drawn. A label can be picked up while the
// Text tool is on; otherwise arrows would take hold of it.
const held = (elements: readonly Element[], tool: Tool) => elements.map((element) => {
  const locked = element.type !== "text" || tool !== "text";
  return element.locked === locked ? element : { ...element, locked };
});
const signature = (elements: readonly Element[]) => elements.map(({ id, version }) => `${id}:${version}`).join(" ");
const underway = (state: DrawingState) =>
  state.cursorButton === "down" || state.newElement || state.editingTextElement || state.resizingElement || state.selectedElementsAreBeingDragged;
const same = (a: DrawingAt, b: DrawingAt) =>
  Math.abs(a.zoom - b.zoom) < 1e-5 && Math.abs(a.scrollX - b.scrollX) < 0.01 && Math.abs(a.scrollY - b.scrollY) < 0.01;

// A thousandth of a unit is finer than any screen shows.
const rounded = (_key: string, value: unknown) =>
  typeof value === "number" && !Number.isInteger(value) ? Math.round(value * 1000) / 1000 : value;
const asMarks = (elements: readonly Element[]) =>
  (JSON.parse(JSON.stringify(elements, rounded)) as Mark[]).filter(({ type }) => markTypes.includes(type));

// The keys a picked label answers to.
const LABEL_KEYS = ["Delete", "Backspace", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];

export default function PhotoDrawing({ marks, at, onMove, tool, ink, onChange, ref }: {
  // What it starts from.
  marks: readonly Mark[];
  // Where the canvas has to be for the drawing to lie on the photo, and what it is
  // told when the canvas moved by itself (Space and a drag): where it may be.
  at: DrawingAt;
  onMove: (to: DrawingAt) => DrawingAt;
  tool: Tool;
  ink: Ink;
  onChange: (changed: boolean) => void;
  ref: Ref<Drawing>;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const [ready, setReady] = useState(false);
  const [plates, setPlates] = useState<Plate[]>([]);
  // The drawing after each finished step, the one it started with first.
  const steps = useRef<Element[][]>([]);
  const latest = useRef({ at, onMove, tool, onChange });
  latest.current = { at, onMove, tool, onChange };

  const note = (elements: readonly Element[], state: DrawingState) => {
    const live = elements.filter((element) => !element.isDeleted);
    const now = labelPlates(live as unknown as Mark[]);
    setPlates((shown) => (JSON.stringify(shown) === JSON.stringify(now) ? shown : now));
    if (underway(state)) return;
    const last = steps.current.at(-1);
    if (last && signature(last) === signature(live)) return;
    // Excalidraw changes its elements in place, so a step keeps copies.
    steps.current.push(live.map((element) => last?.find(({ id, version }) => id === element.id && version === element.version) ?? structuredClone(element)));
    latest.current.onChange(steps.current.length > 1);
  };
  const noteNow = () => { if (api.current && steps.current.length) note(api.current.getSceneElements(), api.current.getAppState()); };
  const finishLabel = () => wrapper.current?.querySelector("textarea")?.dispatchEvent(new FocusEvent("blur"));

  useImperativeHandle(ref, () => ({
    read: () => {
      finishLabel();
      noteNow();
      return { marks: asMarks(steps.current.at(-1) ?? []), changed: steps.current.length > 1 };
    },
    undo: () => {
      finishLabel();
      noteNow();
      if (steps.current.length < 2) return;
      steps.current.pop();
      api.current?.updateScene({ elements: held(structuredClone(steps.current.at(-1)!), latest.current.tool), appState: { selectedElementIds: {} }, captureUpdate });
      latest.current.onChange(steps.current.length > 1);
    },
  }));

  // Excalidraw draws again whenever one of its props changes, so they never do.
  const [props] = useState(() => ({
    initialData: {
      elements: held(marks.map((mark) => ({ ...mark, link: null })) as unknown as Element[], tool),
      appState: {
        ...fixedStyle, ...style(tool, ink),
        viewBackgroundColor: "transparent",
        scrollX: at.scrollX, scrollY: at.scrollY, zoom: { value: at.zoom },
      },
    } as never,
    excalidrawAPI: (instance: unknown) => { api.current = instance as Api; },
    onChange: (elements: unknown, state: unknown) => {
      const { multiElement } = state as State;
      // A press without a drag starts an arrow of many points: it isn't drawn.
      if (multiElement) return drop(api.current!, multiElement);
      note(elements as readonly Element[], state as State);
      setReady(true);
    },
    onScrollChange: (scrollX: number, scrollY: number, zoom: unknown) => {
      const moved = { scrollX, scrollY, zoom: (zoom as { value: number }).value };
      if (same(moved, latest.current.at)) return;
      const to = latest.current.onMove(moved);
      if (!same(moved, to)) put(api.current!, to);
    },
    onPaste: () => false,
    UIOptions: { tools: { image: false }, canvasActions: { loadScene: false, export: false, saveToActiveFile: false, saveAsImage: false, clearCanvas: false, changeViewBackgroundColor: false, toggleTheme: false } } as const,
  }));

  useEffect(() => {
    if (!ready || !api.current) return;
    // A stylus draws without turning the fingers' drawing off.
    api.current.updateScene({ elements: held(api.current.getSceneElements(), tool), appState: { ...style(tool, ink), penDetected: true, penMode: false }, captureUpdate });
    api.current.setActiveTool({ type: canvasTools[tool], locked: tool !== "text" });
  }, [ready, tool, ink]);

  useEffect(() => {
    if (!ready || !api.current) return;
    const { scrollX, scrollY, zoom } = api.current.getAppState();
    const to = { scrollX: at.scrollX, scrollY: at.scrollY, zoom: at.zoom };
    if (!same({ scrollX, scrollY, zoom: zoom.value }, to)) put(api.current, to);
  }, [ready, at.scrollX, at.scrollY, at.zoom]);

  // Before a press reaches the canvas: what it does there.
  useEffect(() => {
    const element = wrapper.current;
    const press = (event: PointerEvent) => {
      if (!api.current || !(event.target instanceof HTMLCanvasElement)) return;
      const state = api.current.getAppState();
      if (event.pointerType === "touch" && !event.isPrimary) {
        // Two fingers move and zoom the photo (photo-stage.tsx), so what the first one began isn't a mark.
        // Excalidraw takes back a pen stroke itself, and keeps a label being typed.
        const begun = wrapper.current?.querySelector("textarea") ? null : state.newElement;
        if (begun && begun.type !== "freedraw") flushSync(() => drop(api.current!, begun));
        return;
      }
      // A press beside a label being typed finishes it.
      if (state.editingTextElement) return;
      const wanted = latest.current.tool === "text" && onLabel(event, api.current.getSceneElements(), state) ? "selection" : canvasTools[latest.current.tool];
      if (state.activeTool.type !== wanted) flushSync(() => api.current!.setActiveTool({ type: wanted, locked: latest.current.tool !== "text" }));
    };
    element?.addEventListener("pointerdown", press, true);
    return () => element?.removeEventListener("pointerdown", press, true);
  }, []);

  // Excalidraw's shortcuts pick tools and open menus that aren't here. Typing, Space
  // (held to drag the photo) and the keys of a picked label reach it; any other key
  // goes to the viewer and the app instead. Escape is the dialog's.
  const keep = (event: KeyboardEvent) => {
    if (!api.current || event.target instanceof HTMLTextAreaElement || event.key === " ") return;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (plain && LABEL_KEYS.includes(event.key) && Object.keys(api.current.getAppState().selectedElementIds).length) return;
    event.stopPropagation();
    if (event.key === "Escape") return;
    const { key, code, ctrlKey, metaKey, shiftKey, altKey, repeat } = event;
    const passed = new window.KeyboardEvent("keydown", { key, code, ctrlKey, metaKey, shiftKey, altKey, repeat, bubbles: true, cancelable: true });
    if (!wrapper.current?.parentElement?.dispatchEvent(passed)) event.preventDefault();
  };

  return (
    <div ref={wrapper} className="photo-drawing" onKeyDownCapture={keep} onContextMenuCapture={(event) => { event.preventDefault(); event.stopPropagation(); }}>
      {plates.map(({ id, x, y, width, height, angle, fill }) => (
        <span key={id} className="photo-drawing__plate" style={{
          left: (x + at.scrollX) * at.zoom, top: (y + at.scrollY) * at.zoom, width: width * at.zoom, height: height * at.zoom,
          borderRadius: PLATE_RADIUS * at.zoom, background: fill, transform: `rotate(${angle}rad)`,
        }} />
      ))}
      <Excalidraw {...props} theme="light" />
    </div>
  );
}

const put = (api: Api, { scrollX, scrollY, zoom }: DrawingAt) =>
  api.updateScene({ appState: { scrollX, scrollY, zoom: { value: zoom } }, captureUpdate });
const drop = (api: Api, { id }: Element) =>
  api.updateScene({
    elements: api.getSceneElements().filter((element) => element.id !== id),
    appState: { newElement: null, multiElement: null, editingTextElement: null },
    captureUpdate,
  });

// Whether a press lands on a label, or beside the picked one, whose handles stand
// around it.
const HANDLES = 30;
function onLabel({ clientX, clientY }: PointerEvent, elements: readonly Element[], { offsetLeft, offsetTop, scrollX, scrollY, zoom, selectedElementIds }: State) {
  const x = (clientX - offsetLeft) / zoom.value - scrollX;
  const y = (clientY - offsetTop) / zoom.value - scrollY;
  return labelPlates(elements as unknown as Mark[]).some((plate) => {
    const around = selectedElementIds[plate.id] ? HANDLES / zoom.value : 0;
    return x >= plate.x - around && x <= plate.x + plate.width + around && y >= plate.y - around && y <= plate.y + plate.height + around;
  });
}
