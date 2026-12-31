import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { X } from "lucide-react";
import { T } from "../../app/copy";
import { openCardOf } from "../../app/open-card";
import { Button, usePhone } from "../../components/shared";
import { guideTargetLabel } from "../../../shared/help-guides";
import { myProfileLink } from "../../../shared/settings-tabs";
import { DRAFT_KEY, PICKED_KEY, endOverlay, readJson, setOverlay, useGuideOverlay, writeJson, type PickedTarget, type TourState } from "./guide-state";
import "./guides.css";

// Help guides in the app: the on-page walkthrough (a ring around
// the step's button and a card beside it) and the Admin editor's Pick on page.
// Their state is in guide-state.ts; the app shell loads this while one runs.

// The element a key names, when it is on screen (not hidden by CSS or a role).
export function findTarget(key: string): HTMLElement | null {
  const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(key) : key;
  for (const element of document.querySelectorAll<HTMLElement>(`[data-guide="${escaped}"]`))
    if (element.getClientRects().length > 0) return element;
  return null;
}

// The page a guide names (its path, never a query). Settings' Profile tab goes
// by its own address, /profile.
const useGuidePath = () => {
  const { pathname, search } = useLocation();
  return `${pathname}${search}` === myProfileLink ? "/profile" : pathname;
};

type Box = { top: number; left: number; width: number; height: number };
const boxOf = (element: Element): Box => {
  const rect = element.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
};
const sameBox = (a: Box | null, b: Box | null) =>
  a === b || (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

// How long a step waits for its button to appear (a page still loading) before
// it says the button isn't on the screen.
const FIND_FOR_MS = 2500;
const RING_GAP = 4;
const CARD_WIDTH = 300;

export function GuideOverlay() {
  const overlay = useGuideOverlay();
  if (!overlay) return null;
  return createPortal(
    overlay.kind === "tour" ? <Walkthrough tour={overlay} /> : <PickMode pick={overlay} />,
    document.body,
  );
}

function Walkthrough({ tour }: { tour: Extract<TourState, { kind: "tour" }> }) {
  const navigate = useNavigate();
  const pathname = useGuidePath();
  const phone = usePhone();
  const step = tour.steps[tour.index];
  const [box, setBox] = useState<Box | null>(null);
  const [missing, setMissing] = useState(false);
  const moved = useRef<number | null>(null);
  const total = tour.steps.length;
  const go = (index: number) => setOverlay({ ...tour, index });

  // Next on a step whose button is on another page goes there first, once:
  // the person may still move on by themselves.
  useEffect(() => {
    if (!step?.target || moved.current === tour.index) return;
    moved.current = tour.index;
    if (pathname !== step.target.path) navigate(step.target.path);
  }, [navigate, pathname, step, tour.index]);

  // Follow the button: it may load late, move as the page scrolls, or vanish.
  useEffect(() => {
    setBox(null);
    setMissing(false);
    if (!step?.target) return;
    const key = step.target.key;
    const started = Date.now();
    let scrolled = false;
    let last: Box | null = null;
    const look = () => {
      const element = findTarget(key);
      if (element) {
        if (!scrolled) {
          scrolled = true;
          openCardOf(element);
          element.scrollIntoView?.({ block: "center", inline: "nearest" });
        }
        const next = boxOf(element);
        if (!sameBox(last, next)) setBox((last = next));
        setMissing(false);
      } else {
        if (last) setBox((last = null));
        if (Date.now() - started > FIND_FOR_MS) setMissing(true);
      }
    };
    look();
    const timer = window.setInterval(look, 150);
    return () => window.clearInterval(timer);
  }, [step, tour.index, pathname]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      endOverlay();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);

  if (!step) return null;
  const ringed = Boolean(step.target && box);
  const cardStyle: CSSProperties | undefined = ringed && !phone && box ? placeCard(box) : undefined;
  const placement = phone ? "phone" : ringed ? "beside" : "center";
  return (
    <>
      {ringed && box && (
        <div className="guide-ring" aria-hidden="true" style={{
          top: box.top - RING_GAP, left: box.left - RING_GAP,
          width: box.width + RING_GAP * 2, height: box.height + RING_GAP * 2,
        }} />
      )}
      <div className={`guide-card guide-card--${placement}`} style={cardStyle} role="dialog" aria-modal="false"
        aria-labelledby="guide-card-title" data-testid="guide-card">
        <div className="guide-card-head">
          <span className="guide-card-count">
            <T id="help.tour.step-of" values={{ n: tour.index + 1, total }}>{"Step {n} of {total}"}</T>
          </span>
          <button type="button" className="guide-card-end" onClick={endOverlay}>
            <X size={14} aria-hidden="true" /><T id="help.tour.end">End</T>
          </button>
        </div>
        <strong id="guide-card-title" className="guide-card-title">{step.title}</strong>
        {step.text && <p className="guide-card-text">{step.text}</p>}
        {step.target && missing && !box && (
          <p className="guide-card-missing" role="status">
            <T id="help.tour.missing">This button isn't on your screen.</T>
          </p>
        )}
        <div className="guide-card-actions">
          <Button type="button" variant="ghost" disabled={tour.index === 0} onClick={() => go(tour.index - 1)}>
            <T id="help.tour.back">Back</T>
          </Button>
          {tour.index < total - 1
            ? <Button type="button" onClick={() => go(tour.index + 1)}><T id="help.tour.next">Next</T></Button>
            : <Button type="button" onClick={endOverlay}><T id="help.tour.done">Done</T></Button>}
        </div>
      </div>
    </>
  );
}

// Below the button when it fits, otherwise above it; lined up with its right
// edge and kept inside the window.
function placeCard(box: Box): CSSProperties {
  const margin = 12;
  const width = Math.min(CARD_WIDTH, window.innerWidth - margin * 2);
  const left = Math.max(margin, Math.min(box.left + box.width - width, window.innerWidth - width - margin));
  const below = box.top + box.height + RING_GAP + 10;
  const roomBelow = window.innerHeight - below;
  return roomBelow >= 180
    ? { top: below, left, width }
    : { top: Math.max(margin, box.top - RING_GAP - 10), left, width, transform: "translateY(-100%)" };
}

function PickMode({ pick }: { pick: Extract<TourState, { kind: "pick" }> }) {
  const navigate = useNavigate();
  const pathname = useGuidePath();
  const [hover, setHover] = useState<{ key: string; box: Box } | null>(null);
  const location = useRef(pathname);
  location.current = pathname;

  useEffect(() => {
    document.body.classList.add("guide-picking");
    const keyed = (event: Event) => (event.target instanceof Element ? event.target.closest<HTMLElement>("[data-guide]") : null);
    const move = (event: MouseEvent) => {
      const element = keyed(event);
      setHover(element ? { key: element.dataset.guide ?? "", box: boxOf(element) } : null);
    };
    // A keyed element's own press would open its drawer or menu: hold it back.
    const block = (event: Event) => {
      if (!keyed(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const choose = (event: MouseEvent) => {
      const element = keyed(event);
      if (!element) return;
      event.preventDefault();
      event.stopPropagation();
      const raw = readJson<{ guideKey: string }>(DRAFT_KEY);
      writeJson(PICKED_KEY, {
        guideKey: raw?.guideKey ?? "",
        stepIndex: pick.stepIndex,
        target: { key: element.dataset.guide ?? "", path: location.current },
      } satisfies PickedTarget);
      setOverlay(null);
      navigate(pick.returnTo);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOverlay(null);
      navigate(pick.returnTo);
    };
    document.addEventListener("mousemove", move, true);
    document.addEventListener("pointerdown", block, true);
    document.addEventListener("mousedown", block, true);
    document.addEventListener("click", choose, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.body.classList.remove("guide-picking");
      document.removeEventListener("mousemove", move, true);
      document.removeEventListener("pointerdown", block, true);
      document.removeEventListener("mousedown", block, true);
      document.removeEventListener("click", choose, true);
      document.removeEventListener("keydown", escape);
    };
  }, [navigate, pick.returnTo, pick.stepIndex]);

  return (
    <>
      {hover && (
        <div className="guide-ring guide-ring--pick" aria-hidden="true" style={{
          top: hover.box.top - RING_GAP, left: hover.box.left - RING_GAP,
          width: hover.box.width + RING_GAP * 2, height: hover.box.height + RING_GAP * 2,
        }}>
          <span className="guide-ring-label">{guideTargetLabel(hover.key)}</span>
        </div>
      )}
      <div className="guide-pick-bar" role="status">
        <span><T id="help.pick.hint">Click a highlighted button to point this step at it. You can open another page first.</T></span>
        <Button type="button" variant="outline" onClick={() => {
          setOverlay(null);
          navigate(pick.returnTo);
        }}><T id="help.pick.cancel">Cancel</T></Button>
      </div>
    </>
  );
}
