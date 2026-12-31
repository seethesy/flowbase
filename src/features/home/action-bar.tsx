import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { GripVertical, Minimize2, Zap } from "lucide-react";
import { useCopy, useLiveEdit } from "../../app/copy";
import { useAuth } from "../../app/auth";
import { topDialog } from "../../app/shortcut-press";
import { useShortcutTitle } from "../../app/shortcuts";
import { OWN_SOUND } from "../../app/sounds";
import { useBarShortcut } from "../../components/shared/bar-shortcut";
import { discardChanges } from "../../components/shared/dialog";
import { useRovingFocus } from "../../components/shared/roving-focus";
import { BarButton } from "./action-bar-button";
import { useBottomBarLift } from "./bottom-bars";
import { PinnedRecordSlot, type EventPopup } from "./pinned-record";
import { useVoiceCapture } from "./voice-capture";
import { useDictate } from "./dictate";
import { useTaskify } from "./taskify";
import { RecordingStrip, VoiceAnnouncer } from "./voice-panel";
import { useBarAway } from "./use-bar-away";
import { fitLabels, useBarPlace } from "./use-bar-place";
import "./action-bar.css";

// The action bar: a small dark pill on every signed-in page that holds quick
// actions (Taskify, Dictate while it is switched on, the pinned lead or event,
// and Minimize). It rests at the bottom centre until a person drags it by the
// handle at its left end (use-bar-place.ts). While a voice action records, the
// bar shows the recording strip in place of its buttons; its transcript panel
// opens beside the bar. A slot whose feature isn't built is not drawn, so the
// bar never shows a dead button. Minimize turns the bar into a round icon at
// the same place, which opens it again and drags like the handle; the choice
// and the place are kept per person on this device. The quick actions shortcut
// does both, and closes what the bar has open with it (bar-shortcut.ts). On a
// phone the bar steps aside while it would be in the way (use-bar-away.ts). Not
// drawn while the live editor is open; print, offline and sign-in pages have no
// app shell, so no bar.
//
// Pressing a bar button never takes focus or the text selection from the page
// (actions work on the focused field or the selected text), and on a computer the
// bar works over open drawers and dialogs: they ignore presses on it
// (`ignoreActionBar` in src/components/shared/dialog.tsx).

// The pinned event's tasks and pull lists over the page, each loaded when it
// first opens, so the bar on every page stays light.
const TasksPopup = lazy(() => import("./tasks-popup").then((module) => ({ default: module.TasksPopup })));
const PullListsPopup = lazy(() => import("./pull-lists-popup").then((module) => ({ default: module.PullListsPopup })));

const collapsedKey = (userId: string) => `flowbase.action-bar.collapsed.${userId}`;
const storedCollapsed = (userId: string) => {
  try {
    return localStorage.getItem(collapsedKey(userId)) === "1";
  } catch {
    return false;
  }
};
const storeCollapsed = (userId: string, value: boolean) => {
  try {
    if (value) localStorage.setItem(collapsedKey(userId), "1");
    else localStorage.removeItem(collapsedKey(userId));
  } catch {
    // Private mode: the choice lasts for this page only.
  }
};

export function ActionBar() {
  const live = useLiveEdit();
  const auth = useAuth();
  if (live.editing || !auth) return null;
  return <Bar key={auth.user.id} userId={auth.user.id} />;
}

function Bar({ userId }: { userId: string }) {
  const [collapsed, setCollapsedState] = useState(() => storedCollapsed(userId));
  const host = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const lift = useBottomBarLift(host);
  const { spot, dragging, grab } = useBarPlace(userId, host, collapsed);
  const away = useBarAway();
  const roving = useRovingFocus(toolbar);
  const toolbarLabel = useCopy("home.action-bar.toolbar", "Quick Actions");
  const collapseLabel = useCopy("home.action-bar.collapse", "Minimize");
  const moveName = useCopy("home.action-bar.move", "Move the Actions bar. Drag, or use the arrow keys. Home puts it back.");
  const moveLabel = useCopy("home.action-bar.move-label", "Drag to move");
  const iconName = useCopy("home.action-bar.open", "Open the Actions bar. Drag, or use the arrow keys, to move it. Home puts it back.");
  const iconLabel = useShortcutTitle("quick-actions", useCopy("home.action-bar.tab", "Actions"));
  // Focus on the bar or its icon goes to what takes its place: the icon, or the
  // open bar's first button.
  const handOver = useRef(false);
  const collapse = (value: boolean) => {
    setCollapsedState(value);
    storeCollapsed(userId, value);
  };
  const setCollapsed = (value: boolean) => {
    handOver.current = Boolean(host.current?.contains(document.activeElement));
    collapse(value);
  };
  useLayoutEffect(() => {
    if (!handOver.current) return;
    handOver.current = false;
    host.current?.querySelector<HTMLElement>("[data-bar-button], .action-bar-icon")?.focus({ preventScroll: true });
  }, [collapsed]);
  const voice = useVoiceCapture();
  const dictate = useDictate(voice);
  const taskify = useTaskify(voice);
  const [popup, setPopup] = useState<EventPopup | null>(null);
  const { pathname } = useLocation();
  useEffect(() => setPopup(null), [pathname]);
  // Closed by the person, focus goes back to the bar as it is now: another popup
  // may have opened this one, and the bar may have been collapsed since.
  const refocus = useRef(false);
  const closePopup = () => {
    refocus.current = true;
    setPopup(null);
  };
  useEffect(() => {
    if (popup || !refocus.current) return;
    refocus.current = false;
    host.current?.querySelector<HTMLElement>("[data-bar-slot='pin'], .action-bar-icon")?.focus({ preventScroll: true });
  }, [popup]);
  const { onFocus } = useBarShortcut(host, {
    open: !collapsed,
    holding: Boolean(popup || taskify.dialog),
    show: () => collapse(false),
    hide: async () => {
      // What would be lost is asked about first. A question already open waits
      // for its answer.
      const top = topDialog();
      const unread = voice.phase === "ready" && Boolean(voice.text.trim());
      if ((unread || taskify.dialog) && top?.getAttribute("role") === "alertdialog") return false;
      if (unread && !(await discardChanges())) return false;
      if (voice.phase !== "idle") voice.discard();
      if (!(await taskify.close())) return false;
      // Something opened from the popup stays, and the popup under it.
      if (top?.matches(".action-popup")) setPopup(null);
      collapse(true);
      return true;
    },
  });
  const barStyle: Record<string, string> = spot
    ? { "--bar-left": `${spot.left}px`, "--bar-top": `${spot.top}px`, "--bar-height": `${spot.height}px`, "--bar-room": `${spot.room}px`, "--action-bar-lift": `${spot.lift}px` }
    : { "--action-bar-lift": `${lift}px` };
  const Popup = popup?.kind === "tasks" ? TasksPopup : PullListsPopup;
  const recording = voice.phase === "starting" || voice.phase === "recording" || voice.phase === "transcribing";
  return (
    // aria-live keeps the bar reachable by assistive tech while a drawer or
    // dialog hides the rest of the page from it.
    <>
      <div ref={host} className="action-bar-host" data-action-bar="" aria-live="polite"
        data-away={away} data-placed={spot ? "" : undefined} data-dragging={dragging ? "" : undefined}
        data-opens={spot?.down ? "down" : undefined} data-panel={spot?.panel}
        data-taskify-end={spot?.taskifyEnd ? "" : undefined} data-pin-end={spot?.pinEnd ? "" : undefined}
        onPointerOver={() => fitLabels(host.current)} onFocus={(event) => { onFocus(event); fitLabels(host.current); }}
        style={barStyle as React.CSSProperties}>
        {collapsed ? (
          <button type="button" className="action-bar__button action-bar-icon" aria-label={iconName}
            {...grab} onClick={() => setCollapsed(false)}>
            <Zap aria-hidden="true" />
            <span className="action-bar__label" aria-hidden="true">{iconLabel}</span>
          </button>
        ) : (
          <div className="action-bar-stack">
            {dictate.panel}
            {taskify.panel}
            <div ref={toolbar} className="action-bar" role="toolbar" aria-label={toolbarLabel} aria-orientation="horizontal"
              onKeyDown={roving.onKeyDown} onFocus={roving.onFocus}>
              <button type="button" className="action-bar__button action-bar__grip" aria-label={moveName} {...{ [OWN_SOUND]: "" }} {...grab}>
                <GripVertical size={14} aria-hidden="true" />
                <span className="action-bar__label" aria-hidden="true">{moveLabel}</span>
              </button>
              {recording ? <RecordingStrip voice={voice} focusStop={dictate.byKeyboard || taskify.byKeyboard} /> : (
                <>
                  {taskify.button && (
                    <>
                      {taskify.button}
                      <span className="action-bar__divider" aria-hidden="true" />
                    </>
                  )}
                  {dictate.button && (
                    <>
                      {dictate.button}
                      <span className="action-bar__divider" aria-hidden="true" />
                    </>
                  )}
                  <PinnedRecordSlot onPopup={setPopup} />
                  <span className="action-bar__divider" aria-hidden="true" />
                  <BarButton label={collapseLabel} shortcut="quick-actions" onPress={() => setCollapsed(true)} data-bar-slot="collapse">
                    <Minimize2 size={18} aria-hidden="true" />
                  </BarButton>
                </>
              )}
            </div>
            <VoiceAnnouncer voice={voice} />
          </div>
        )}
      </div>
      {/* Outside the bar, so the dialogs' presses aren't the bar's. */}
      {taskify.dialog}
      {popup && (
        // A link followed from the popup leaves it, one to the page under it too.
        <div style={{ display: "contents" }} onClick={(event) => {
          if (event.defaultPrevented && (event.target as Element).closest("a[href]")) setPopup(null);
        }}>
          <Suspense fallback={null}>
            <Popup key={`${popup.kind}:${popup.eventId}`} eventId={popup.eventId} title={popup.title} onClose={closePopup} />
          </Suspense>
        </div>
      )}
    </>
  );
}
