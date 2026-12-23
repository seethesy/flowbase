import { createContext, useContext } from "react";
import type { Query } from "@tanstack/react-query";

// Data loaded for a page that isn't on screen yet (LoadedEventPages). The hooks
// under this context mark what they watch, so a load nobody is waiting for runs
// no loading bar and never holds back the page on screen. Once a page on view
// asks for the same data, it counts like any other.
export const BackgroundData = createContext(false);

const BACKGROUND = { background: true };
export const useLoadMeta = () => (useContext(BackgroundData) ? BACKGROUND : undefined);

export const loadsForView = (query: Query) =>
  !query.observers.length || query.observers.some((observer) => !observer.options.meta?.background);
