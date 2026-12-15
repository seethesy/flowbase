import type { ReactNode } from "react";
import { usePageLayout } from "./layout-state";
import { RecordColumns } from "./record-columns";
import "./record-page.css";
import "./glance.css";

// The Option A record page (FLOW-601, FLOW-607): with no saved arrangement the
// page's code columns draw as a wide column and a 320px rail; a saved one
// keeps its own grid. Either way a card in a column keeps its own height
// (FLOW-850, RecordColumns).
export function RecordPageLayout({ pageKey, children }: { pageKey: string; children: ReactNode }) {
  const layout = usePageLayout(pageKey, [], null);
  return (
    <div className={layout.doc ? "record-page-layout" : "record-page-layout record-default-layout"}>
      <RecordColumns.Provider value={true}>{children}</RecordColumns.Provider>
    </div>
  );
}

// At a glance tiles for a record with no field registry source (an invoice,
// an order list, FLOW-607/610) are the shared GlanceTiles (FLOW-612).
export { GlanceTiles, type GlanceTile } from "./glance";
