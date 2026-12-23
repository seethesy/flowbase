import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLocation } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { T, useCopy, useLiveEdit } from "../../app/copy";
import { useAuth } from "../../app/auth";
import { useShortcutTitle } from "../../app/shortcuts";
import { BarButton, keepFocus } from "./action-bar-button";
import { PinnedRecordSlot, type EventPopup } from "./pinned-record";
import { useVoiceCapture } from "./voice-capture";
import { useDictate } from "./dictate";
import { useTaskify } from "./taskify";
import { RecordingStrip, VoiceAnnouncer } from "./voice-panel";
import "./action-bar.css";

// The action bar: a small dark pill centred at the bottom of every
// signed-in page that holds quick actions (Taskify, Dictate while it is
// switched on, the pinned lead or event, and Collapse). While a voice action records, the bar shows the
// recording strip in place of its buttons; its transcript panel opens above
// the bar. A slot whose feature isn't built is not drawn, so the bar never
// shows a dead button. Collapse leaves an "Actions" tab; the choice is kept
// per person on this device. Not drawn while the live editor is open; print,
// offline and sign-in pages have no app shell, so no bar.
//
// Pressing a bar button never takes focus or the text selection from the page
// (actions work on the focused field or the selected text), and the bar works
// over open drawers and dialogs: they ignore presses on it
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

// Bars a page keeps along the bottom of the screen (the editors' phone Save
// bar, a drawer's or bottom sheet's buttons, the foot of the bar's own popup on
// a phone, anything marked data-bottom-bar): the action bar sits just above the
// one under it.
const BOTTOM_BARS = ".doc-phone-bar, .drawer-foot, .action-popup .app-dialog-actions, [data-bottom-bar]";
export function useBottomBarLift(bar: React.RefObject<HTMLElement | null>) {
  const [lift, setLift] = useState(0);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const own = bar.current?.firstElementChild?.getBoundingClientRect();
      const height = window.innerHeight;
      let next = 0;
      for (const element of document.querySelectorAll<HTMLElement>(BOTTOM_BARS)) {
        const rect = element.getBoundingClientRect();
        // A bar whose bottom reaches the band the action bar sits in when
        // not lifted (16px above the edge), such as a form card's buttons.
        if (!rect.height || rect.bottom < height - 16 - (own?.height || 48) - 8) continue;
        // Only a bar under the action bar: overlapping it side to side.
        if (own && own.width && (rect.right <= own.left || rect.left >= own.right)) continue;
        next = Math.max(next, Math.ceil(height - rect.top));
      }
      setLift((current) => (current === next ? current : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    // A drawer slides in after it is added: measure again once it stops.
    document.addEventListener("transitionend", schedule, true);
    document.addEventListener("animationend", schedule, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      document.removeEventListener("transitionend", schedule, true);
      document.removeEventListener("animationend", schedule, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [bar]);
  return lift;
}

// The arrow keys move between the toolbar's buttons; Tab enters at the one
// last used.
export function useRovingFocus(toolbar: React.RefObject<HTMLElement | null>) {
  const buttons = () => [...(toolbar.current?.querySelectorAll<HTMLButtonElement>("[data-bar-button]") ?? [])];
  const settle = (current: HTMLButtonElement | undefined) => {
    for (const button of buttons()) button.tabIndex = button === current ? 0 : -1;
  };
  useLayoutEffect(() => {
    const all = buttons();
    if (!all.some((button) => button.tabIndex === 0)) settle(all[0]);
  });
  return {
    onFocus: (event: React.FocusEvent<HTMLElement>) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-bar-button]");
      if (button && toolbar.current?.contains(button)) settle(button);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const all = buttons();
      const index = all.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0) return;
      const next = event.key === "ArrowRight" ? all[(index + 1) % all.length]
        : event.key === "ArrowLeft" ? all[(index - 1 + all.length) % all.length]
          : event.key === "Home" ? all[0]
            : event.key === "End" ? all.at(-1)
              : undefined;
      if (!next) return;
      event.preventDefault();
      settle(next);
      next.focus();
    },
  };
}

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
  const roving = useRovingFocus(toolbar);
  const toolbarLabel = useCopy("home.action-bar.toolbar", "Quick actions");
  const collapseLabel = useCopy("home.action-bar.collapse", "Collapse action bar");
  const tabTitle = useShortcutTitle("quick-actions");
  const setCollapsed = (value: boolean) => {
    setCollapsedState(value);
    storeCollapsed(userId, value);
  };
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
    host.current?.querySelector<HTMLElement>("[data-bar-slot='pin'], .action-bar-tab")?.focus({ preventScroll: true });
  }, [popup]);
  const Popup = popup?.kind === "tasks" ? TasksPopup : PullListsPopup;
  const recording = voice.phase === "starting" || voice.phase === "recording" || voice.phase === "transcribing";
  return (
    // aria-live keeps the bar reachable by assistive tech while a drawer or
    // dialog hides the rest of the page from it.
    <>
      <div ref={host} className="action-bar-host" data-action-bar="" aria-live="polite"
        style={{ "--action-bar-lift": `${lift}px` } as React.CSSProperties}>
        {collapsed ? (
          <button type="button" className="action-bar-tab" title={tabTitle} data-shortcut="quick-actions"
            onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => setCollapsed(false)}>
            <T id="home.action-bar.tab">Actions</T>
          </button>
        ) : (
          <div className="action-bar-stack">
            {dictate.panel}
            {taskify.panel}
            <div ref={toolbar} className="action-bar" role="toolbar" aria-label={toolbarLabel} aria-orientation="horizontal"
              onKeyDown={roving.onKeyDown} onFocus={roving.onFocus}>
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
                  <BarButton label={collapseLabel} onPress={() => setCollapsed(true)} data-bar-slot="collapse">
                    <ChevronDown size={18} aria-hidden="true" />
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
