import { Link } from "react-router-dom";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { designInTab, type DesignTab } from "../../../shared/marketing";
import { useAllCanvaDesigns } from "./marketing-cards";
import "./marketing-cards.css";

// A Marketing tab's Canva designs live on Overview, so the tab's header
// links there: "Designs (3)" while the tab has designs, opening Overview with
// the tab's chip chosen; nothing while it has none. The tab's note lives on
// Marketing › Notes, which the header doesn't link to. Each header wraps it in
// <LayoutItem id="marketing-tab.links">, one item of its row.
export function MarketingTabLinks({ tab }: { tab: Exclude<DesignTab, "overview"> }) {
  const { can } = usePermissions();
  const marketing = can("marketing.read");
  const designs = useAllCanvaDesigns(marketing);
  if (!marketing) return null;
  const count = (designs.data ?? []).filter((design) => designInTab(design, tab)).length;
  if (!count) return null;
  return (
    <span className="marketing-tab-links">
      <Link className="marketing-tab-link" to={`/marketing/overview?designs=${tab}`}>
        <T id="marketing-tab-links.designs" values={{ count }}>{"Designs ({count})"}</T>
      </Link>
    </span>
  );
}
