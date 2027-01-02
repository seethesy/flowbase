import { useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Eraser, Eye, EyeOff, Pencil, Type, Undo2 } from "lucide-react";
import { Button } from "../../components/shared";
import { confirmDialog, discardChanges } from "../../components/shared/dialog";
import { isStale } from "../../components/stale-reload";
import { Dropdown } from "../../components/ui/Dropdown";
import { T } from "../../app/copy";
import { photosApi } from "../../services/photos";
import type { Mark, PhotoMarkup } from "../../../shared/photo-markup";
import type { Photo } from "../../../shared/photos";
import type { Drawing, Tool } from "./photo-drawing";
import { inks, type Ink } from "./photo-labels";

// Marking up a photo in the viewer: the tools, and what becomes of the drawing. It
// is saved as a whole in place of the markup it started from, and only if nobody
// saved another in between.

export type PhotoMarking = ReturnType<typeof usePhotoMarking>;
export function usePhotoMarking({ photo, onSaved, onLoaded }: {
  photo: Photo;
  // The photo as the save left it, with what was saved.
  onSaved: (photo: Photo, marks: Mark[]) => void;
  // Somebody else's newer markup was loaded in place of the drawing.
  onLoaded: () => void;
}) {
  const drawing = useRef<Drawing>(null);
  // The markup the drawing starts from; `round` starts a drawing over.
  const [start, setStart] = useState<(PhotoMarkup & { round: number }) | null>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [ink, setInk] = useState<Ink>("red");
  const [original, setOriginal] = useState(false);
  // Null until the drawing tools are in.
  const [changed, setChanged] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; stale: boolean } | null>(null);

  const begin = (markup: PhotoMarkup) => {
    setStart((now) => ({ ...markup, round: (now?.round ?? 0) + 1 }));
    setOriginal(false);
    setChanged(null);
    setError(null);
  };
  const end = () => {
    setStart(null);
    setChanged(null);
    setError(null);
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError({ message: cause instanceof Error ? cause.message : String(cause), stale: isStale(cause) });
    } finally {
      setBusy(false);
    }
  };
  const send = (marks: Mark[]) => run(async () => {
    const saved = await photosApi.saveMarkup(photo.id, { marks, updatedAt: start?.updatedAt ?? null });
    end();
    onSaved(saved, marks);
  });
  // A label still being typed counts: reading the drawing finishes it.
  const mayDrop = async () => !drawing.current?.read().changed || (await discardChanges());

  return {
    drawing, start, tool, ink, original, error, setChanged, setOriginal, begin,
    changed: Boolean(changed),
    busy,
    loading: changed === null,
    ready: changed !== null && !busy,
    pick: (next: Tool) => {
      drawing.current?.read();
      setTool(next);
      setOriginal(false);
    },
    color: (next: Ink) => {
      drawing.current?.read();
      setInk(next);
    },
    undo: () => drawing.current?.undo(),
    save: () => {
      const now = drawing.current?.read();
      if (!now || busy) return;
      if (now.changed) void send(now.marks);
      else end();
    },
    cancel: async () => {
      if (!busy && (await mayDrop())) end();
    },
    clear: async () => {
      const sure = await confirmDialog({
        title: <T id="photos.marking.clear-title">Clear this photo's markup?</T>,
        body: <T id="photos.marking.clear-body">Everything drawn on it is removed for everyone. The photo itself stays as it is.</T>,
        confirmLabel: <T id="photos.marking.clear">Clear Markup</T>,
        tone: "danger",
      });
      if (sure) await send([]);
    },
    loadCurrent: async () => {
      if (await mayDrop()) await run(async () => {
        begin(await photosApi.markup(photo.id));
        onLoaded();
      });
    },
  };
}

const tools: { id: Tool; icon: ReactNode; label: ReactNode }[] = [
  { id: "pen", icon: <Pencil size={16} aria-hidden />, label: <T id="photos.marking.pen">Pen</T> },
  { id: "arrow", icon: <ArrowUpRight size={16} aria-hidden />, label: <T id="photos.marking.arrow">Arrow</T> },
  { id: "text", icon: <Type size={16} aria-hidden />, label: <T id="photos.marking.text">Text</T> },
];
const colors: { value: Ink; text: string; name: ReactNode }[] = [
  { value: "red", text: "Red", name: <T id="photos.marking.red">Red</T> },
  { value: "blue", text: "Blue", name: <T id="photos.marking.blue">Blue</T> },
  { value: "green", text: "Green", name: <T id="photos.marking.green">Green</T> },
  { value: "black", text: "Black", name: <T id="photos.marking.black">Black</T> },
  { value: "white", text: "White", name: <T id="photos.marking.white">White</T> },
];
const Color = ({ value, name }: { value: Ink; name: ReactNode }) => (
  <span className="photo-viewer__color"><span className="photo-viewer__swatch" style={{ background: inks[value] }} />{name}</span>
);

export function MarkingTools({ marking }: { marking: PhotoMarking }) {
  const { start, tool, ink, original, changed, ready } = marking;
  return (
    <div className="photo-viewer__bar" role="group" aria-label="Markup Tools">
      {tools.map(({ id, icon, label }) => (
        <Button key={id} variant="ghost" aria-pressed={tool === id} disabled={!ready} onClick={() => marking.pick(id)}>{icon}{label}</Button>
      ))}
      <Dropdown variant="bar" className="btn btn-ghost" aria-label="Color" value={ink} disabled={!ready}
        summary={<Color {...colors.find(({ value }) => value === ink)!} />}
        options={colors.map(({ value, text, name }) => ({ value, text, label: <Color value={value} name={name} /> }))}
        onValueChange={(value) => marking.color(value as Ink)} />
      <Button variant="ghost" disabled={!ready || !changed} onClick={marking.undo}><Undo2 size={16} aria-hidden /><T id="photos.marking.undo">Undo</T></Button>
      <ShowOriginal on={original} onChange={marking.setOriginal} />
      {start?.updatedAt && (
        <Button variant="destructive-ghost" disabled={!ready} onClick={() => void marking.clear()}><Eraser size={16} aria-hidden /><T id="photos.marking.clear">Clear Markup</T></Button>
      )}
    </div>
  );
}

// Hides the markup: for as long as it is held, or until it is pressed again.
const HELD_MS = 400;
export function ShowOriginal({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const press = useRef<{ at: number; was: boolean } | null>(null);
  return (
    <Button variant="ghost" aria-pressed={on}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // So it hears the finger lift wherever that is.
        event.currentTarget.setPointerCapture?.(event.pointerId);
        press.current = { at: event.timeStamp, was: on };
        onChange(true);
      }}
      onPointerUp={(event) => {
        const began = press.current;
        press.current = null;
        if (began && (began.was || event.timeStamp - began.at >= HELD_MS)) onChange(false);
      }}
      onPointerCancel={() => {
        if (press.current) onChange(press.current.was);
        press.current = null;
      }}
      // From the keyboard: a pointer's click was handled above.
      onClick={(event) => event.detail === 0 && onChange(!on)}>
      {on ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
      <T id="photos.marking.show-original">Show Original</T>
    </Button>
  );
}
