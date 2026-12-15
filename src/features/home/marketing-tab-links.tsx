import { Link } from "react-router-dom";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import type { AreaNoteKey } from "../../../shared/area-notes";
import { designInTab, type DesignTab } from "../../../shared/marketing";
import { areaNotesApi } from "../../services/area-notes";
import { useAllCanvaDesigns } from "./marketing-cards";
import "./marketing-cards.css";

// FLOW-853: a Marketing tab's notes and Canva designs each have one home (the
// note on Marketing › Notes, the designs on Overview), so the tab's header
// links there: a quiet "Notes" link, with a dot while the tab's note has text,
// and "Designs (3)" while the tab has designs, opening Overview with the tab's
// chip chosen. Overview, which holds the designs, has the Notes link only.
// Each header wraps it in <LayoutItem id="marketing-tab.links">, one item of
// its row.
export function MarketingTabLinks({ tab }: { tab: DesignTab }) {
  const { can } = usePermissions();
  const marketing = can("marketing.read");
  const key = `marketing.${tab}` as AreaNoteKey;
  const note = useResource(["area-notes", key], () => areaNotesApi.get(key), { enabled: marketing });
  const designs = useAllCanvaDesigns(marketing && tab !== "overview");
  if (!marketing) return null;
  const hasText = Boolean(note.data?.body.trim());
  const count = tab === "overview" ? 0 : (designs.data ?? []).filter((design) => designInTab(design, tab)).length;
  return (
    <span className="marketing-tab-links">
      <Link className="marketing-tab-link" to={`/marketing/notes?note=${tab}`} data-has-text={hasText || undefined}>
        <T id="marketing-tab-links.notes">Notes</T>
        {hasText && <>
          <span className="marketing-tab-link__dot" aria-hidden />
          <span className="sr-only"><T id="marketing-tab-links.notes.has-text">(has text)</T></span>
        </>}
      </Link>
      {count > 0 && (
        <Link className="marketing-tab-link" to={`/marketing/overview?designs=${tab}`}>
          <T id="marketing-tab-links.designs" values={{ count }}>{"Designs ({count})"}</T>
        </Link>
      )}
    </span>
  );
}
