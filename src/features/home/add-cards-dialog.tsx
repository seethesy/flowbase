import { useState } from "react";
import { Check, LayoutGrid, Plus, X } from "lucide-react";
import { DASHBOARD_MAX_CARDS, hideCard, isLibraryCard, layoutCards, placeOf, removeCard, showCard, type DashboardLayout } from "../../../shared/dashboard-layout";
import type { CardSketch, DashboardCard } from "../../../shared/dashboard-cards";
import { Plural, T, useCopy } from "../../app/copy";
import { Button, EmptyState, ErrorText, LoadingSkeleton } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { useSourceNames } from "./library-card";
import "./add-cards-dialog.css";

// Customize's "Add cards": every card this person can put on their Dashboard,
// with a search box and one chip per sidebar heading. Add puts a card at the
// bottom of the first column, Added takes it off again. The changes are part of
// Customize, so its own Done saves them and its Cancel drops them.

// A drawn picture of what a card looks like, not its data.
function Sketch({ kind }: { kind: CardSketch }) {
  return (
    <span className="add-cards__sketch" data-sketch={kind} aria-hidden="true">
      {Array.from({ length: kind === "calendar" ? 12 : kind === "gallery" ? 6 : kind === "tiles" || kind === "chart" ? 4 : 3 }, (_, index) => <span key={index} />)}
    </span>
  );
}

export function AddCardsDialog({ cards, error, layout, onChange, onClose }: {
  // null while the catalog loads.
  cards: readonly DashboardCard[] | null;
  error: string | null;
  layout: DashboardLayout;
  onChange: (layout: DashboardLayout) => void;
  onClose: () => void;
}) {
  const names = useSourceNames();
  const [search, setSearch] = useState("");
  const [heading, setHeading] = useState<string | null>(null);
  // What was on the Dashboard when the dialog opened, to count the changes.
  const [before] = useState(() => new Set(layout.columns.flat()));
  const searchLabel = useCopy("dashboard.library.search", "Find cards by name or page");
  const chipsLabel = useCopy("dashboard.library.pages", "Pages");
  const closeLabel = useCopy("dashboard.library.close", "Close");

  const headings = [...new Map((cards ?? []).map((card) => [card.groupId, names.group(card)]))];
  const words = search.trim().toLocaleLowerCase();
  const shown = (cards ?? []).filter((card) =>
    (!heading || card.groupId === heading)
    && (!words || card.title.toLocaleLowerCase().includes(words) || names.source(card).toLocaleLowerCase().includes(words)));

  const on = new Set(layout.columns.flat());
  const added = [...on].filter((id) => !before.has(id)).length;
  const removed = [...before].filter((id) => !on.has(id)).length;
  const full = layoutCards(layout).length >= DASHBOARD_MAX_CARDS;
  const toggle = (id: string) =>
    // The Dashboard's own cards go to the hidden list, as Hide puts them.
    onChange(!placeOf(layout, id) ? showCard(layout, id) : isLibraryCard(id) ? removeCard(layout, id) : hideCard(layout, id));

  return (
    <Dialog open onClose={onClose} size="lg" className="add-cards" title={<T id="dashboard.library.title">Add cards</T>}
      actions={<>
        <span className="add-cards__count" role="status">
          {added > 0 && <Plural id="dashboard.library.added-count" count={added} one="{count} card added" other="{count} cards added" />}
          {added > 0 && removed > 0 && " · "}
          {removed > 0 && <Plural id="dashboard.library.removed-count" count={removed} one="{count} card removed" other="{count} cards removed" />}
        </span>
        <Button onClick={onClose}><T id="dashboard.library.done">Done</T></Button>
      </>}>
      <Button variant="ghost" size="icon" className="add-cards__close" aria-label={closeLabel} onClick={onClose}><X size={18} aria-hidden="true" /></Button>
      <input type="search" className="add-cards__search" aria-label={searchLabel} placeholder={searchLabel} data-copy-id="dashboard.library.search"
        value={search} onChange={(event) => setSearch(event.target.value)} />
      {error ? <ErrorText message={error} /> : !cards ? <LoadingSkeleton /> : <>
        <div className="add-cards__chips" role="group" aria-label={chipsLabel}>
          <button type="button" className="pill add-cards__chip" aria-pressed={!heading} onClick={() => setHeading(null)}>
            <T id="dashboard.library.all-pages">All pages</T>
          </button>
          {headings.map(([id, name]) => (
            <button key={id} type="button" className="pill add-cards__chip" aria-pressed={heading === id} onClick={() => setHeading(id)}>{name}</button>
          ))}
        </div>
        <div className="add-cards__results">
          {shown.length ? (
            <ul className="add-cards__tiles">
              {shown.map((card) => {
                const isOn = on.has(card.id);
                return (
                  <li key={card.id} className="add-cards__tile" data-card={card.id}>
                    <Sketch kind={card.sketch} />
                    <strong className="add-cards__title">{card.title}</strong>
                    <span className="add-cards__source">{names.source(card)}</span>
                    <span className="add-cards__description">{card.description}</span>
                    <Button variant="outline" className={`add-cards__toggle${isOn ? " is-on" : ""}`} disabled={!isOn && full}
                      aria-label={isOn ? `Added ${card.title}, ${names.source(card)}` : `Add ${card.title}, ${names.source(card)}`} onClick={() => toggle(card.id)}>
                      {isOn
                        ? <><Check size={16} aria-hidden="true" /><T id="dashboard.library.added">Added</T></>
                        : <><Plus size={16} aria-hidden="true" /><T id="dashboard.library.add">Add</T></>}
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState icon={LayoutGrid} title={<T id="dashboard.library.no-match">No cards match</T>}
              action={{ label: <T id="dashboard.library.clear-search">Clear search</T>, onClick: () => { setSearch(""); setHeading(null); } }} />
          )}
        </div>
      </>}
    </Dialog>
  );
}
