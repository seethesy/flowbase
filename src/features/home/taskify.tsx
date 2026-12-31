import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ChevronUp, ListChecks } from "lucide-react";
import { Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button } from "../../components/ui/button";
import { eventsApi } from "../../services/core";
import { leadsApi } from "../../services/leads";
import { businessToday } from "../../../shared/time";
import { pageRecord } from "../../../shared/action-bar-pin";
import { rowKey, type ReviewRecord, type ReviewRow, type SharedValues } from "../tasks/review-rows";
import { TASKIFY_MAX_ROWS, taskifyText } from "../tasks/taskify-split";
import { BarButton, keepFocus } from "./action-bar-button";
import { moveInMenu, usePinnedRecord } from "./pinned-record";
import { readSelection, type SelectedText } from "./selected-text";
import type { VoiceCapture } from "./voice-capture";
import { TranscriptPanel } from "./voice-panel";

// The review dialog loads when it first opens, so the action bar on every
// page stays light.
const TaskReviewDialog = lazy(() => import("../tasks/task-review-list").then((module) => ({ default: module.TaskReviewDialog })));

// Taskify: text selected on the page, or a few tasks said aloud, become task
// rows in the review list (Review tasks), every row unticked, before
// anything is created. The rows' record is the pinned lead or event, else
// the lead or event whose page is open. With text selected the button goes
// straight to the list; with nothing selected (or from the arrow beside it,
// or a long press) it opens a small menu: From selection and Say the tasks.

export const TASKIFY = "taskify";

type Review = { rows: ReviewRow[]; note: ReactNode; leftOut: number };

// The record new tasks go to: the pinned one, else the page's lead or event.
function useTaskRecord(wanted: boolean): { record: ReviewRecord | null; ready: boolean } {
  const pinned = usePinnedRecord();
  const { pathname } = useLocation();
  const page = pageRecord(pathname);
  const onPage = page && page.kind !== "proposal" ? page : null;
  const enabled = wanted && !pinned && Boolean(onPage);
  const named = useResource(["taskify", "record", onPage?.kind ?? "", onPage?.id ?? ""], async (): Promise<ReviewRecord> => {
    if (onPage!.kind === "event") return { kind: "event", id: onPage!.id, title: (await eventsApi.get(onPage!.id)).title };
    const lead = await leadsApi.get(onPage!.id);
    return { kind: "lead", id: onPage!.id, title: lead.eventName?.trim() || lead.name };
  }, { enabled });
  if (pinned) {
    const record: ReviewRecord | null = pinned.eventId ? { kind: "event", id: pinned.eventId, title: pinned.name }
      : pinned.leadId ? { kind: "lead", id: pinned.leadId, title: pinned.name } : null;
    return { record, ready: true };
  }
  if (!onPage) return { record: null, ready: true };
  return { record: named.data ?? null, ready: !enabled || !named.loading };
}

// The selection as it is now, following the page's selection changes.
function useSelection() {
  const [selected, setSelected] = useState<SelectedText | null>(() => readSelection());
  useEffect(() => {
    let frame = 0;
    const read = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = readSelection();
        setSelected((now) => (now?.text === next?.text && now?.source === next?.source ? now : next));
      });
    };
    document.addEventListener("selectionchange", read);
    document.addEventListener("select", read, true);
    return () => {
      document.removeEventListener("selectionchange", read);
      document.removeEventListener("select", read, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return selected;
}

export function useTaskify(voice: VoiceCapture) {
  const { actor, can } = usePermissions();
  const selected = useSelection();
  // The selection when the button was pressed: a tap can clear it first.
  const held = useRef<SelectedText | null>(null);
  const [menu, setMenu] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const reviewCloser = useRef<() => Promise<boolean>>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const { record, ready } = useTaskRecord(menu || Boolean(review) || voice.purpose === TASKIFY);
  const { pathname } = useLocation();
  const lines = selected?.lines ?? 0;
  const label = useCopy("home.action-bar.taskify", "Taskify");
  const litOne = useCopy("home.action-bar.taskify-lines.one", "Taskify {count} Selected Line", { count: lines });
  const litOther = useCopy("home.action-bar.taskify-lines.other", "Taskify {count} Selected Lines", { count: lines });
  const moreLabel = useCopy("home.action-bar.taskify-more", "More Ways to Taskify");

  // The menu closes on Esc, an outside press and on leaving the page.
  useEffect(() => setMenu(false), [pathname]);
  useEffect(() => {
    if (!menu) return;
    const outside = (event: Event) => {
      if (!wrap.current?.contains(event.target as Node)) setMenu(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setMenu(false);
      wrap.current?.querySelector<HTMLButtonElement>("[data-bar-button]")?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  if (!actor || !can("tasks.write")) return { button: null, panel: null, dialog: null, byKeyboard: false, close: () => true };

  const fromText = (text: string, note: ReactNode, speech: boolean) => {
    const split = taskifyText(text, { speech });
    setReview({
      rows: split.rows.map((row) => ({ key: rowKey(), ticked: false, title: row.title, notes: row.notes, ...(row.due ? { due: row.due } : {}) })),
      note,
      leftOut: split.leftOut,
    });
  };
  const fromSelection = (pick: SelectedText) => {
    setMenu(false);
    fromText(pick.text, pick.source
      ? <Plural id="home.taskify.made-from-in" count={pick.lines} values={{ source: pick.source }}
        one="Made from {count} selected line in {source}." other="Made from {count} selected lines in {source}." />
      : <Plural id="home.taskify.made-from" count={pick.lines} one="Made from {count} selected line." other="Made from {count} selected lines." />, false);
  };
  const current = () => readSelection() ?? held.current;
  const openMenu = (keyboard: boolean) => {
    held.current = current();
    setMenu((open) => !open);
    if (keyboard) requestAnimationFrame(() => menuBox.current?.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled])")?.focus());
  };
  const press = (keyboard: boolean) => {
    const pick = current();
    if (pick) fromSelection(pick);
    else openMenu(keyboard);
  };
  const say = (keyboard: boolean) => {
    if (!voice.online) return;
    setMenu(false);
    setByKeyboard(keyboard);
    void voice.start(TASKIFY);
  };
  const makeTasks = () => {
    const text = voice.text;
    voice.discard();
    fromText(text, <T id="home.taskify.made-from-speech">Made from what you said.</T>, true);
  };

  const pick = selected ?? held.current;
  // The button and its arrow are one split control, drawn joined.
  const button = (
    <div className="taskify" data-joined ref={wrap} onPointerDownCapture={() => { held.current = readSelection(); }}>
      <BarButton label={lines ? (lines === 1 ? litOne : litOther) : label} onPress={press}
        onLongPress={() => openMenu(false)}
        className={`taskify__button${lines ? " is-lit" : ""}`} data-bar-slot="taskify">
        <ListChecks size={18} aria-hidden="true" />
        {lines > 0 && <span className="taskify__count" aria-hidden="true">{lines}</span>}
      </BarButton>
      <BarButton label={moreLabel} onPress={openMenu} className="taskify__more" expanded={menu}
        controls={menu ? menuId : undefined} data-bar-slot="taskify-menu">
        <ChevronUp size={14} aria-hidden="true" />
      </BarButton>
      {menu && (
        <div className="pin-menu taskify-menu" id={menuId} ref={menuBox} role="menu" aria-label={label} onKeyDown={moveInMenu}>
          <p className="pin-menu__head">
            {record ? <T id="home.taskify.goes-to" values={{ record: record.title }}>{"Tasks go to {record}"}</T>
              : ready ? <T id="home.taskify.goes-to-none">Tasks go to no record</T> : <>&nbsp;</>}
          </p>
          <div className="pin-menu__rows">
            <button type="button" role="menuitem" tabIndex={-1} data-row="selection"
              className={`pin-menu__row${pick ? "" : " is-missing"}`} aria-disabled={pick ? undefined : true}
              onMouseDown={keepFocus} onClick={() => pick && fromSelection(pick)}>
              <span className="pin-menu__name"><T id="home.taskify.from-selection">From Selection</T></span>
              <span className="pin-menu__detail">
                {pick ? <Plural id="home.taskify.lines" count={pick.lines} one="{count} line" other="{count} lines" />
                  : <T id="home.taskify.select-first">Select text first</T>}
              </span>
            </button>
            {voice.supported && (
              <button type="button" role="menuitem" tabIndex={-1} data-row="say"
                className={`pin-menu__row${voice.online ? "" : " is-missing"}`} aria-disabled={voice.online ? undefined : true}
                onMouseDown={keepFocus} onClick={(event) => say(event.detail === 0)}>
                <span className="pin-menu__name"><T id="home.taskify.say">Say the Tasks</T></span>
                {!voice.online && <span className="pin-menu__detail"><T id="home.action-bar.dictate-offline">Needs a connection</T></span>}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );

  const showPanel = voice.purpose === TASKIFY && (voice.phase === "ready" || voice.phase === "error");
  const panel = showPanel ? (
    <TranscriptPanel voice={voice} focusText={byKeyboard}
      tag={ready ? (record ? <T id="home.taskify.tag" values={{ record: record.title }}>{"For: {record}"}</T>
        : <T id="home.taskify.tag-none">For: no record</T>) : undefined}
      note={<T id="home.taskify.voice-note">The recording is deleted. Nothing is created until you review the tasks.</T>}
      primary={<Button type="button" onClick={makeTasks} disabled={!voice.text.trim()}><T id="home.taskify.make-tasks">Make Tasks</T></Button>} />
  ) : null;

  const shared: SharedValues = {
    record,
    due: { date: businessToday(), time: null },
    // As New task: you, for someone who can't delegate; else nobody yet.
    assigneeIds: actor && !can("tasks.delegate") ? [actor.userId] : [],
    managerIds: null,
  };
  const dialog = review && ready ? <Suspense fallback={null}>
    <TaskReviewDialog mode="entry" title={<T id="home.taskify.title">Review Tasks</T>}
      rows={review.rows} shared={shared}
      lead={review.leftOut > 0 ? <Plural id="home.taskify.left-out" count={review.leftOut} values={{ limit: TASKIFY_MAX_ROWS }}
        one="{count} more task was left out: at most {limit} are made at once." other="{count} more tasks were left out: at most {limit} are made at once." /> : undefined}
      note={review.note}
      empty={<T id="home.taskify.empty">No tasks found in that text.</T>}
      closer={reviewCloser}
      onClose={() => setReview(null)} />
  </Suspense> : null;

  // Closes the menu and the review list with the bar. The list asks first about
  // changed rows; false when it stays open.
  const close = () => {
    setMenu(false);
    if (reviewCloser.current) return reviewCloser.current();
    setReview(null);
    return true;
  };
  return { button, panel, dialog, byKeyboard: byKeyboard && voice.purpose === TASKIFY, close };
}
