import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { useLocation } from "react-router-dom";
import { useNavigate } from "../use-navigate";
import type { Action } from "../../../shared/policy";
import { lastRecord, recordOf, type RecordPageKind } from "../last-record";
import { arrangedGroups, matchNavigation, secondaryPages, useNavigationVersion, visiblePlaces } from "../navigation";
import { usePermissions } from "../permissions";
import { allowEditorMove } from "./edit-navigation";

// The editor top bar's Page menu. The sidebar's headings and pages
// (only those this person may see, hidden ones left out), Settings and
// Help, and the record pages, each opening a sample record: the last one
// viewed on this device, else the newest. Choosing one switches the
// canvas to it and stays in edit mode; staged changes stay staged.
// Its button shows the page being edited ("Staffing › Notes"), cut with "…"
// when long, the full name on hover. Edit chrome: its wording isn't wrapped
// in <T>.

type Entry = { key: string; label: string; heading: string; to: string; navGroup?: string; record?: RecordPageKind };

const recordPages: { kind: RecordPageKind; label: string; read: Action }[] = [
  { kind: "events", label: "Event", read: "events.read" },
  { kind: "clients", label: "Client", read: "clients.read" },
  { kind: "venues", label: "Venue", read: "venues.read" },
  { kind: "vendors", label: "Vendor", read: "vendors.read" },
  { kind: "staff", label: "Staff Member", read: "staff.read" },
  { kind: "inventory", label: "Inventory Item", read: "inventory.read" },
  { kind: "proposals", label: "Proposal", read: "proposals.read" },
];

type Dated = { id: string; createdAt?: string | null };
const newestOf = (rows: Dated[]) => [...rows].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))[0]?.id ?? null;

// The newest record of a kind, or null when there is none (or it can't be read).
export async function newestRecord(kind: RecordPageKind): Promise<string | null> {
  try {
    const core = await import("../../services/core");
    switch (kind) {
      case "events":
        return newestOf((await core.eventsApi.list()).rows);
      case "clients":
        return newestOf((await core.clientsApi.list()).rows);
      case "venues":
        return newestOf((await core.venuesApi.list()).rows);
      case "inventory":
        return newestOf((await core.inventoryApi.list()).rows);
      case "vendors":
        return newestOf((await (await import("../../services/vendors")).vendorsApi.list()).rows);
      case "staff":
        return newestOf(await (await import("../../services/staff")).staffApi.list());
      case "proposals": {
        // Proposals are listed per event: the newest events' newest proposal.
        const { proposalsApi } = await import("../../services/proposals");
        const events = [...(await core.eventsApi.list()).rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10);
        for (const event of events) {
          const found = newestOf(await proposalsApi.list(event.id));
          if (found) return found;
        }
        return null;
      }
    }
  } catch {
    return null;
  }
}

// The name the Page button shows: "Heading › Page" for the sidebar's pages,
// the page's own name for the others and the record pages.
export const entryName = (entry: { heading: string; label: string; navGroup?: string }) => (entry.navGroup ? `${entry.heading} › ${entry.label}` : entry.label);

export function PageMenu({ fallback, onRefused }: { fallback: string; onRefused: (text: string) => void }) {
  useNavigationVersion();
  const { actor, can } = usePermissions();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  const current = matchNavigation(pathname);
  const currentRecord = recordOf(pathname);
  const entries: Entry[] = [
    ...arrangedGroups().flatMap((group) =>
      visiblePlaces(group, actor).map((tab) => ({ key: `${group.copyId}.${tab.copyId}`, label: tab.name, heading: group.name, to: tab.to, navGroup: group.name })),
    ),
    ...secondaryPages.map((page) => ({ key: page.copyId, label: page.name, heading: "Other Pages", to: page.to })),
    ...recordPages.filter((page) => can(page.read)).map((page) => ({ key: `record.${page.kind}`, label: page.label, heading: "Records", to: "", record: page.kind })),
  ];
  const isCurrent = (entry: Entry) =>
    entry.record
      ? currentRecord?.kind === entry.record
      : !currentRecord && (entry.navGroup ? current?.tab.to === entry.to && current.group.name === entry.navGroup : pathname === entry.to);
  const currentEntry = entries.find(isCurrent);
  const currentName = currentEntry ? entryName(currentEntry) : fallback;
  const term = query.trim().toLowerCase();
  const shown = term ? entries.filter((entry) => `${entry.heading} ${entry.label}`.toLowerCase().includes(term)) : entries;
  const headings = [...new Set(shown.map((entry) => entry.heading))];
  const go = async (entry: Entry) => {
    let to = entry.to;
    if (entry.record) {
      setBusy(entry.key);
      const id = lastRecord(entry.record) ?? (await newestRecord(entry.record));
      setBusy(null);
      if (!id) {
        onRefused(`There is no ${entry.label.toLowerCase()} to open yet.`);
        return;
      }
      to = `/${entry.record}/${encodeURIComponent(id)}`;
    }
    setOpen(false);
    setQuery("");
    allowEditorMove();
    navigate(to, entry.navGroup ? { state: { navGroup: entry.navGroup } } : undefined);
  };
  return (
    <div className="editor-page-menu" ref={wrap}>
      <button
        type="button"
        className="editor-page-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Page: ${currentName}`}
        title={currentName}
        onClick={() => setOpen(!open)}
      >
        <span className="editor-page-current">{currentName}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="editor-page-popover" role="dialog" aria-label="Page Menu">
          <label className="editor-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" aria-label="Search Pages" placeholder="Search pages" value={query} autoFocus onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div role="menu" aria-label="Pages" className="editor-page-list">
            {headings.length === 0 && <p className="muted">No page matches.</p>}
            {headings.map((heading) => (
              <div role="group" aria-label={heading} key={heading}>
                <div className="editor-page-heading" aria-hidden="true">{heading}</div>
                {shown.filter((entry) => entry.heading === heading).map((entry) => {
                  const checked = isCurrent(entry);
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      role="menuitemradio"
                      aria-checked={checked}
                      aria-label={`${heading} › ${entry.label}`}
                      className="editor-page-item"
                      disabled={busy === entry.key}
                      onClick={() => void go(entry)}
                    >
                      <span className="editor-page-check" aria-hidden="true">{checked && <Check size={13} />}</span>
                      {entry.label}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
