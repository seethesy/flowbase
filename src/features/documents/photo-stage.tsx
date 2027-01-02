import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { clsx } from "clsx";
import { T } from "../../app/copy";
import type { Photo } from "../../../shared/photos";
import { FIT, keyView, MAX_ZOOM, nextLevel, panBy, pinch, place, wheelZoom, zoomAt, type Point, type Size, type View } from "./photo-zoom";

// The photo of the viewer with its zoom: what is on view of it, and the stage that
// draws it and takes the mouse, the wheel and the fingers.

export type PhotoView = ReturnType<typeof usePhotoView>;
export function usePhotoView(photo: Photo) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState<Size | null>(null);
  const [shown, setShown] = useState<{ id: string; view: View; src?: string; thumb?: Size; full?: Size; failed?: boolean }>({ id: "", view: FIT });
  // Another photo starts as a whole. Its link stays the one it opened with: a
  // renewed link to the same file would load the photo again.
  if (shown.id !== photo.id || (!shown.src && photo.urls)) setShown({ id: photo.id, view: FIT, src: photo.urls?.display });
  const change = (to: Partial<typeof shown>) => setShown((now) => (now.id === photo.id ? { ...now, ...to } : now));

  const size = shown.full ?? shown.thumb;
  const latest = useRef({ shown, size, room });
  latest.current = { shown, size, room };
  // Works from the newest view: two events can come before the next render.
  const look = (to: (view: View, size: Size, room: Size) => View) => {
    const now = latest.current;
    if (!now.size || !now.room) return FIT;
    const view = to(now.shown.view, now.size, now.room);
    latest.current = { ...now, shown: { ...now.shown, view } };
    change({ view });
    return view;
  };
  useLayoutEffect(() => {
    if (!stage) return;
    const measure = () => setRoom({ width: stage.clientWidth, height: stage.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);

  return {
    stage, setStage, room, size, view: shown.view, look,
    src: shown.src, failed: Boolean(shown.failed), loaded: Boolean(shown.full),
    // Where the photo is, once its shape and the room for it are known.
    at: size && room?.width && room.height ? place(shown.view, size, room) : null,
    zoomed: shown.view.zoom > 1,
    largest: shown.view.zoom >= MAX_ZOOM,
    fit: () => void look(() => FIT),
    step: (by: 1 | -1) => void look((view, photoSize, stageSize) => zoomAt(view, photoSize, stageSize, nextLevel(view.zoom, by))),
    // Answers whether the key was the viewer's.
    press: (event: KeyboardEvent) => {
      const { size: photoSize, room: stageSize } = latest.current;
      const to = photoSize && stageSize && keyView(latest.current.shown.view, photoSize, stageSize, event);
      if (to) look(() => to);
      return Boolean(to);
    },
    onThumb: (thumb: Size) => change({ thumb }),
    onFull: (full: Size) => change({ full }),
    // The link may have run out while the photo was open: the newest one is tried once.
    onError: () => change(photo.urls && photo.urls.display !== shown.src ? { src: photo.urls.display } : { failed: true }),
  };
}

const spot = (stage: HTMLElement, { clientX, clientY }: { clientX: number; clientY: number }): Point => {
  const { left, top } = stage.getBoundingClientRect();
  return { x: clientX - left, y: clientY - top };
};
const natural = (image: HTMLImageElement): Size => ({ width: image.naturalWidth, height: image.naturalHeight });

export function PhotoStage({ photo, zoom, markup, children }: {
  photo: Photo;
  zoom: PhotoView;
  // The saved markup drawn over the photo.
  markup?: ReactNode;
  // The drawing while the photo is being marked up; it takes the pointer then.
  children?: ReactNode;
}) {
  const { stage, setStage, at, look } = zoom;
  const drawing = Boolean(children);
  const pointers = useRef(new Map<number, Point>());
  const latest = useRef({ look, drawing });
  latest.current = { look, drawing };
  // A finger still down as the drawing takes over isn't heard lifting.
  useEffect(() => pointers.current.clear(), [drawing]);

  // Not as React props: those can't keep the page from scrolling and zooming too.
  // Ahead of the drawing (capture), which has a wheel and a pinch of its own.
  useEffect(() => {
    if (!stage) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      latest.current.look((view, size, room) => zoomAt(view, size, room, wheelZoom(view.zoom, event), spot(stage, event)));
    };
    // Safari's own events for a trackpad's pinch.
    let from = 1;
    const gesture = (event: Event) => {
      event.preventDefault();
      if (latest.current.drawing || pointers.current.size) return;
      const { scale, clientX, clientY } = event as Event & { scale: number; clientX: number; clientY: number };
      latest.current.look((view, size, room) => {
        if (event.type === "gesturestart") from = view.zoom;
        return zoomAt(view, size, room, from * scale, spot(stage, { clientX, clientY }));
      });
    };
    stage.addEventListener("wheel", wheel, { passive: false, capture: true });
    stage.addEventListener("gesturestart", gesture);
    stage.addEventListener("gesturechange", gesture);
    return () => {
      stage.removeEventListener("wheel", wheel, { capture: true });
      stage.removeEventListener("gesturestart", gesture);
      stage.removeEventListener("gesturechange", gesture);
    };
  }, [stage]);

  // One finger, or the mouse, drags a zoomed photo; two zoom it and move it along.
  // Under the drawing only two fingers are the stage's: one draws.
  const press = (event: PointerEvent<HTMLDivElement>) => {
    if (drawing ? event.pointerType !== "touch" : event.button !== 0) return;
    if (!drawing) event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, spot(event.currentTarget, event));
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const before = [...pointers.current.values()];
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, spot(event.currentTarget, event));
    const [a, b] = pointers.current.values();
    if (b) {
      if (drawing) event.stopPropagation();
      look((view, size, room) => pinch(view, size, room, [before[0], before[1]], [a, b]));
    } else if (!drawing) look((view, size, room) => panBy(view, size, room, { x: a.x - before[0].x, y: a.y - before[0].y }));
  };
  const lift = (event: PointerEvent) => pointers.current.delete(event.pointerId);

  return (
    <div ref={setStage} className={clsx("photo-viewer__stage", zoom.zoomed && "is-zoomed")}
      {...(drawing
        ? { onPointerDownCapture: press, onPointerMoveCapture: move, onPointerUpCapture: lift, onPointerCancelCapture: lift }
        : { onPointerDown: press, onPointerMove: move, onPointerUp: lift, onPointerCancel: lift })}>
      {!photo.urls || zoom.failed ? (
        <p className="photo-viewer__missing"><T id="photos.viewer.unavailable">This photo can't be shown right now.</T></p>
      ) : (
        <div className="photo-viewer__photo" style={at ?? undefined} hidden={!at} aria-busy={!zoom.loaded}>
          {!zoom.loaded && <img key={`${photo.id}-thumb`} src={photo.urls.thumb} alt="" draggable={false} onLoad={(event) => zoom.onThumb(natural(event.currentTarget))} />}
          <img key={photo.id} src={zoom.src} alt={photo.title} draggable={false}
            onLoad={(event) => zoom.onFull(natural(event.currentTarget))} onError={zoom.onError} />
          {markup}
        </div>
      )}
      {children}
    </div>
  );
}
