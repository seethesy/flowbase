import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../../app/queryClient";
import { layoutQueryKey } from "../../app/copy";
import { LAYOUT_STALE_MS } from "../../app/live-edit/layout-state";
import { setMarketingAnalyticsFilled } from "../../app/navigation";
import { layoutApi } from "../../services/layout";
import type { SavedLayout } from "../../../shared/layout";
import { blockShown } from "../../../shared/page-grid";

// Marketing analytics (FLOW-851) is listed (Marketing's tab row, Sales ›
// Analytics' Marketing analytics view) only once its saved page layout holds a
// card or text box an Admin added. Its address keeps working either way.
export const MARKETING_ANALYTICS_PAGE = "marketing.analytics";

export const analyticsFilled = (saved: SavedLayout | undefined) =>
  Boolean(saved?.layout.blocks.some((block) => block.kind !== "builtin" && blockShown(block)));

// Reads the page's saved layout (the same query its PageGrid uses, so a save in
// live edit shows the tab at once) and tells the navigation.
export function useMarketingAnalyticsShown(enabled = true) {
  const query = useQuery({
    queryKey: layoutQueryKey(MARKETING_ANALYTICS_PAGE),
    queryFn: () => layoutApi.get(MARKETING_ANALYTICS_PAGE),
    staleTime: LAYOUT_STALE_MS,
    enabled,
  }, queryClient);
  const shown = analyticsFilled(query.data);
  useEffect(() => {
    if (query.isSuccess) setMarketingAnalyticsFilled(shown);
  }, [query.isSuccess, shown]);
  return shown;
}
