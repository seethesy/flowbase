import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { paletteSchema, type PaletteDoc } from "../../../shared/layout-palette";
import { cleanDefaults, resolveDefaults, type PageDefaults } from "../../../shared/page-defaults";
import { request } from "../../services/core";
import { useLiveEdit } from "../copy";

// The saved colors document, which also holds the app defaults:
// read by every page, since each page draws with its Page
// defaults over the app's. Small, so it loads with the page grid.

export const PALETTE_QUERY_KEY = ["layout-palette"] as const;
const response = z.object({ palette: paletteSchema.nullable() });

export const paletteApi = {
  get: () => request(response, "/api/layout-palette"),
  save: (doc: PaletteDoc) => request(response, "/api/layout-palette", "PUT", doc),
};

// The app defaults as the page shows them: staged in live edit, else saved.
export function useAppDefaults() {
  const live = useLiveEdit();
  const query = useQuery({ queryKey: PALETTE_QUERY_KEY, queryFn: paletteApi.get, staleTime: 5 * 60_000 });
  const saved = query.data?.palette?.pageDefaults;
  const defaults = live.appDefaultsPending ?? saved;
  const stage = (next: PageDefaults | undefined) => {
    const clean = cleanDefaults(next) ?? {};
    live.stageAppDefaults(JSON.stringify(clean) === JSON.stringify(saved ?? {}) ? null : clean);
  };
  return { defaults, saved, stage };
}

// A page's defaults over the app's: what the page draws with.
export function usePageDefaults(own: PageDefaults | undefined) {
  const app = useAppDefaults().defaults;
  return resolveDefaults(own, app);
}
