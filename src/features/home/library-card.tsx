import { Component, Suspense, useMemo, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import type { DashboardCard } from "../../../shared/dashboard-cards";
import { copyText, T, useLiveEdit } from "../../app/copy";
import { PageGrid } from "../../app/live-edit/page-grid";
import { SoleCardContext } from "../../app/live-edit/sole-card";
import { navKey } from "../../app/navigation";
import { CardPlaceholder, ErrorText } from "../../components/shared";
import { libraryCardPages } from "./library-card-pages";
import { PageLocation } from "./page-location";

// A card from another page on a person's Dashboard. Its own page renders out of
// sight, with its own requests and permission checks, and puts only this card
// here, so the card is never a second copy that could differ.

// A card's heading and page as the sidebar words them ("Marketing › Overview").
export function useSourceNames() {
  const live = useLiveEdit();
  const word = ({ id, name }: DashboardCard["group"]) => (id ? copyText(live, navKey(id), name) : name);
  return {
    group: (card: DashboardCard) => word(card.group),
    source: (card: DashboardCard) => `${word(card.group)} › ${word(card.page)}`,
  };
}

// A card whose page fails to draw says so in its own place; the others stay.
class CardBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <p role="alert"><T id="dashboard.library.failed">This card could not be shown. Open its page to see it.</T></p>
      : this.props.children;
  }
}

export function LibraryCard({ card }: { card: DashboardCard }) {
  const names = useSourceNames();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [placed, setPlaced] = useState(false);
  const { pageKey, blockId, title, path } = card;
  const sole = useMemo(() => ({ pageKey, blockId, title, slot, onPlaced: setPlaced }), [pageKey, blockId, title, slot]);
  const Page = libraryCardPages[path.split("?")[0]];
  return (
    <div className="dashboard-library-card" data-placed={placed ? "true" : undefined}>
      <Link className="dashboard-library-card__source" to={path}>{names.source(card)}<ChevronRight size={14} aria-hidden="true" /></Link>
      <CardBoundary>
        <div className="dashboard-library-card__page">
          <SoleCardContext.Provider value={sole}>
            <PageLocation path={path}>
              <Suspense fallback={null}>{Page ? <Page /> : <PageGrid pageKey={pageKey}>{null}</PageGrid>}</Suspense>
            </PageLocation>
          </SoleCardContext.Provider>
        </div>
        <div className="dashboard-library-card__slot" ref={setSlot} />
        {!placed && <div className="dashboard-library-card__waiting"><CardPlaceholder title={title} lines={5} /></div>}
      </CardBoundary>
    </div>
  );
}

// A card from another page before the catalog has answered, when it can't, or
// once it no longer lists the card.
export function UnknownLibraryCard({ error, gone }: { error: string | null; gone: boolean }) {
  if (error) return <ErrorText message={error} />;
  return gone ? <p className="muted"><T id="dashboard.library.gone">This card is no longer available to you.</T></p> : <CardPlaceholder lines={5} />;
}
