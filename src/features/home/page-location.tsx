import { useContext, useMemo, useState, type ReactNode } from "react";
import {
  parsePath,
  Router,
  UNSAFE_LocationContext as LocationContext,
  UNSAFE_NavigationContext as NavigationContext,
  UNSAFE_RouteContext as RouteContext,
  type Location,
  type Navigator,
  type To,
} from "react-router-dom";

// A page drawn at an address of its own while the browser stays where it is: its
// filters and tabs, kept in the address, change only this copy, and a link to
// another page opens it as usual. A page sending itself elsewhere (a redirect)
// is ignored. The router allows no router inside another, so the page gets a
// fresh router context.
const noRoute = { outlet: null, matches: [], isDataRoute: false };
const at = (to: To, from: Location): Location => {
  const path = typeof to === "string" ? parsePath(to) : to;
  return { ...from, pathname: path.pathname ?? from.pathname, search: path.search ?? "", hash: path.hash ?? "" };
};

export function PageLocation({ path, children }: { path: string; children: ReactNode }) {
  const outer = useContext(NavigationContext).navigator;
  const [location, setLocation] = useState<Location>(() => at(path, { pathname: "/", search: "", hash: "", state: null, key: "default" } as Location));
  const { pathname } = location;
  const navigator = useMemo<Navigator>(() => {
    const here = (to: To) => {
      const next = typeof to === "string" ? parsePath(to).pathname : to.pathname;
      return !next || next === pathname;
    };
    return {
      createHref: (to) => outer.createHref(to),
      encodeLocation: outer.encodeLocation && ((to) => outer.encodeLocation!(to)),
      go: (delta) => outer.go(delta),
      push: (to, state, options) => (here(to) ? setLocation((from) => at(to, from)) : outer.push(to, state, options)),
      replace: (to) => {
        if (here(to)) setLocation((from) => at(to, from));
      },
    };
  }, [outer, pathname]);
  return (
    <LocationContext.Provider value={null as never}>
      <RouteContext.Provider value={noRoute as never}>
        <Router location={location} navigator={navigator}>{children}</Router>
      </RouteContext.Provider>
    </LocationContext.Provider>
  );
}
