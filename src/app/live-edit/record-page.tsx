import type { ReactNode } from "react";
import { pageDefaults } from "../../../shared/page-layout-defaults";
import { usePageLayout } from "./layout-state";
import { RecordColumns } from "./record-columns";
import "./record-page.css";
import "./glance.css";

// The Option A record page: with no saved arrangement the
// page's code columns draw as a wide column and a 320px rail, or at their own
// shares on a page whose columns end level (`level` in
// shared/page-layout-defaults.ts); a saved one keeps its own grid. How a card
// in a column is sized: RecordColumns.
export function RecordPageLayout({ pageKey, children }: { pageKey: string; children: ReactNode }) {
  const layout = usePageLayout(pageKey, [], null);
  const level = Boolean(pageDefaults[pageKey]?.level);
  return (
    <div className={`record-page-layout${layout.doc ? "" : level ? " record-level-layout" : " record-default-layout"}`}>
      <RecordColumns.Provider value={level ? "level" : "own"}>{children}</RecordColumns.Provider>
    </div>
  );
}

// At a glance tiles for a record with no field registry source (an invoice,
// an order list) are the shared GlanceTiles.
export { GlanceTiles, type GlanceTile } from "./glance";
