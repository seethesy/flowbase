import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { Pin } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { queryClient } from "../../app/queryClient";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { StatusPill } from "../../components/ui/status-pill";
import { showToast } from "../../components/shared/toast";
import { actionBarPinApi } from "../../services/action-bar-pin";
import { activeRow, isPinnedPage, pageRecord, shortPinName, type PinnedRecord, type PinRow, type PinTarget } from "../../../shared/action-bar-pin";
import type { EventStatus } from "../../../shared/core-records";
import type { PipelineStatus } from "../../../shared/pipeline";
import { BarButton } from "./action-bar-button";
import { PinEventTabs } from "./pin-event-tabs";

// The action bar's pinned lead or event. With nothing pinned, the pin
// button pins the lead or event the page belongs to; then it shows the
// record's short name and opens a menu of its pages (lead, proposal, event,
// BEO and food), of the parts of the event that open over the page (tasks and
// pull lists), and of Food and Drinks to put on the event or take off it
// (pin-event-tabs.tsx). The pin is saved with the person on the
// server; statuses and counts are read when the menu opens and follow live
// updates.

export const pinKey = ["action-bar-pin"] as const;
// The pinned record, or null: Taskify's default record for new tasks.
export function usePinnedRecord(): PinnedRecord | null {
  return useResource(pinKey, actionBarPinApi.get).data ?? null;
}

// Tasks and Pull Lists open over the page (action-popup.tsx).
export type EventPopup = { kind: "tasks" | "pull_lists"; eventId: string; title: string };

const NOTE_MS = 3000;

export function PinnedRecordSlot({ onPopup }: { onPopup: (popup: EventPopup) => void }) {
  const pin = useResource(pinKey, actionBarPinApi.get);
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // The menu's own question (removing Food or Drinks) is open over it.
  const asking = useRef(false);
  const menuId = useId();
  const pinLabel = useCopy("home.action-bar.pin", "Pin This Lead or Event");
  const pinned = pin.data ?? null;
  const pinnedLabel = useCopy("home.action-bar.pinned", "Pinned: {name}", { name: pinned?.name ?? "" });
  const failed = useCopy("home.action-bar.pin-failed", "Couldn't change the pin");

  // The menu closes on Esc, an outside press and on leaving the page. Its own
  // question and the toast its changes show (with their Undo) aren't outside.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Element;
      if (asking.current || wrap.current?.contains(target) || target.closest?.(".toast")) return;
      setOpen(false);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || asking.current) return;
      setOpen(false);
      wrap.current?.querySelector<HTMLButtonElement>("[data-bar-button]")?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(false), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);
  // A pin that goes away (archived, access lost) closes the menu.
  useEffect(() => {
    if (!pinned) setOpen(false);
  }, [pinned]);

  const change = async (action: () => Promise<PinnedRecord | null>) => {
    if (busy) return;
    setBusy(true);
    try {
      // The menu's own load, still on its way, would bring back the pin as it was.
      await queryClient.cancelQueries({ queryKey: pinKey, exact: true });
      pin.replace(await action());
      setOpen(false);
    } catch (error) {
      showToast({ lead: failed, text: error instanceof Error ? error.message : undefined });
      pin.reload();
    } finally {
      setBusy(false);
    }
  };
  const page = pageRecord(pathname);
  const pinPage = (target: PinTarget) => change(() => actionBarPinApi.pin(target));

  const press = (byKeyboard: boolean) => {
    if (!pinned) {
      if (page) void pinPage(page);
      else setNote(true);
      return;
    }
    if (open) {
      setOpen(false);
      return;
    }
    // Statuses and counts as they are now.
    pin.reload();
    setOpen(true);
    if (byKeyboard) requestAnimationFrame(() => menu.current?.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled])")?.focus());
  };

  // Focus is on the pin first, so it comes back to the bar when the popup closes.
  const openPopup = (kind: EventPopup["kind"]) => {
    if (!pinned?.eventId) return;
    setOpen(false);
    wrap.current?.querySelector<HTMLButtonElement>("[data-bar-button]")?.focus({ preventScroll: true });
    onPopup({ kind, eventId: pinned.eventId, title: pinned.eventTitle ?? pinned.name });
  };

  return (
    <div className="pinned-record" ref={wrap}>
      <BarButton
        label={pinned ? pinnedLabel : pinLabel}
        onPress={press}
        className={pinned ? "pinned-record__button is-pinned" : "pinned-record__button"}
        expanded={pinned ? open : undefined}
        controls={pinned && open ? menuId : undefined}
        data-bar-slot="pin"
      >
        <Pin size={18} aria-hidden="true" />
        {pinned && <span className="pinned-record__name" aria-hidden="true">{shortPinName(pinned.name)}</span>}
      </BarButton>
      {note && (
        <p className="pinned-record__note" role="status">
          <T id="home.action-bar.pin-hint">Open a lead or event to pin it.</T>
        </p>
      )}
      {pinned && open && (
        <PinMenu
          id={menuId}
          ref={menu}
          pin={pinned}
          active={activeRow(pinned, pathname)}
          pinThis={page && !isPinnedPage(pinned, page) ? () => void pinPage(page) : null}
          unpin={() => void change(actionBarPinApi.unpin)}
          close={() => setOpen(false)}
          openPopup={openPopup}
          onAsking={(next) => { asking.current = next; }}
        />
      )}
    </div>
  );
}

// Up and Down move between the menu's items.
export function moveInMenu(event: KeyboardEvent<HTMLElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled])")];
  if (!items.length) return;
  event.preventDefault();
  event.stopPropagation();
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
    : event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
  items[next].focus();
}

function PinMenu({ id, ref, pin, active, pinThis, unpin, close, openPopup, onAsking }: {
  id: string;
  ref: React.Ref<HTMLDivElement>;
  pin: PinnedRecord;
  active: PinRow["key"] | null;
  pinThis: (() => void) | null;
  unpin: () => void;
  close: () => void;
  openPopup: (kind: EventPopup["kind"]) => void;
  onAsking: (asking: boolean) => void;
}) {
  const { can } = usePermissions();
  return (
    <div className="pin-menu" id={id} ref={ref} role="menu" aria-label={pin.name} onKeyDown={moveInMenu}>
      <p className="pin-menu__head" title={pin.name}>{pin.name}</p>
      <div className="pin-menu__rows">
        {pin.rows.map((row) => row.to && (row.key === "tasks" || row.key === "pull_lists") ? (
          <button key={row.key} type="button" role="menuitem" tabIndex={-1} aria-haspopup="dialog" data-row={row.key} className="pin-menu__row"
            onMouseDown={(event) => event.preventDefault()} onClick={() => openPopup(row.key as EventPopup["kind"])}>
            <span className="pin-menu__name"><RowName row={row} /></span>
            <span className="pin-menu__detail"><RowDetail row={row} /></span>
          </button>
        ) : row.to ? (
          <Link key={row.key} to={row.to} role="menuitem" tabIndex={-1} data-row={row.key}
            className={`pin-menu__row${row.key === active ? " is-active" : ""}`}
            aria-current={row.key === active ? "page" : undefined}
            onMouseDown={(event) => event.preventDefault()} onClick={close}>
            <span className="pin-menu__name"><RowName row={row} /></span>
            <span className="pin-menu__detail"><RowDetail row={row} /></span>
          </Link>
        ) : (
          <div key={row.key} role="menuitem" aria-disabled="true" data-row={row.key} className="pin-menu__row is-missing">
            <span className="pin-menu__name"><RowName row={row} /></span>
            <span className="pin-menu__detail"><MissingReason row={row} /></span>
          </div>
        ))}
      </div>
      <div className="pin-menu__divider" role="separator" />
      {pin.eventId && can("events.write") && <>
        <PinEventTabs eventId={pin.eventId} name={pin.name} onAsking={onAsking} />
        <div className="pin-menu__divider" role="separator" />
      </>}
      {pinThis && (
        <button type="button" role="menuitem" tabIndex={-1} className="pin-menu__row pin-menu__action"
          onMouseDown={(event) => event.preventDefault()} onClick={pinThis}>
          <T id="home.action-bar.pin-this">Pin This Page Instead</T>
        </button>
      )}
      <button type="button" role="menuitem" tabIndex={-1} className="pin-menu__row pin-menu__action"
        onMouseDown={(event) => event.preventDefault()} onClick={unpin}>
        <T id="home.action-bar.unpin">Unpin</T>
      </button>
    </div>
  );
}

function RowName({ row }: { row: PinRow }) {
  switch (row.key) {
    case "lead": return <T id="home.action-bar.row-lead">Lead</T>;
    case "proposal": return <T id="home.action-bar.row-proposal">Proposal</T>;
    case "event": return <T id="home.action-bar.row-event">Event</T>;
    case "beo": return <T id="home.action-bar.row-beo">BEO</T>;
    case "tasks": return <T id="home.action-bar.row-tasks">Tasks</T>;
    case "pull_lists": return <T id="home.action-bar.row-pull-lists">Pull Lists</T>;
    case "kitchen_menu": return <T id="home.action-bar.row-kitchen-menu">Food</T>;
  }
}

function RowDetail({ row }: { row: PinRow }) {
  if ((row.key === "lead" || row.key === "event") && row.status)
    return <StatusPill status={row.status as PipelineStatus | EventStatus} />;
  if (row.key === "proposal") {
    if (row.version === null) return row.sent ? <T id="home.action-bar.proposal-sent">Sent</T> : <T id="home.action-bar.proposal-draft">Draft</T>;
    return row.sent
      ? <T id="home.action-bar.proposal-version-sent" values={{ version: row.version }}>{"v{version} sent"}</T>
      : <T id="home.action-bar.proposal-version-draft" values={{ version: row.version }}>{"v{version} draft"}</T>;
  }
  if (row.key === "tasks" && row.open !== null)
    return <T id="home.action-bar.tasks-open" values={{ count: row.open }}>{"{count} open"}</T>;
  return null;
}

function MissingReason({ row }: { row: PinRow }) {
  switch (row.missing) {
    case "no_event": return <T id="home.action-bar.no-event">No event yet</T>;
    case "no_proposal": return <T id="home.action-bar.no-proposal">No proposal yet</T>;
    case "no_beo": return <T id="home.action-bar.no-beo">No BEO yet</T>;
    case "no_pull_list": return <T id="home.action-bar.no-pull-list">No pull list yet</T>;
    case "no_kitchen_menu": return <T id="home.action-bar.no-kitchen-menu">No food yet</T>;
    case null:
    default: return null;
  }
}
