import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import type { Actor } from "../../../../shared/access";
import { T } from "../../../app/copy";
import { canSee, matchNavigation, pageHiddenFrom, useNavigationVersion } from "../../../app/navigation";
import { usePermissions } from "../../../app/permissions";
import { listPlaces, listRegistry, type ListChoice } from "./list-registry";

// Whether the viewer may open an address: their role's permission for the tab
// that owns it, and no heading or tab hidden from them.
export function opensFor(address: string, actor: Actor | null) {
  const match = matchNavigation(address.split("?")[0]);
  return Boolean(match && canSee(match.tab, actor) && !pageHiddenFrom(match, actor));
}

// A chip per place the list's values are offered or shown. Each opens its
// place; one the viewer may not open is a plain chip.
export function UsedIn({ list, labelId }: { list: ListChoice; labelId: string }) {
  useNavigationVersion();
  const { actor } = usePermissions();
  const places = listRegistry[list].usedIn;
  if (!places.length)
    return <p className="list-used-in__none"><T id="settings.list-used-in.none">Not used anywhere yet. Safe to leave empty.</T></p>;
  return (
    <ul className="list-used-in" aria-labelledby={labelId}>
      {places.map((id) => {
        const { name, to } = listPlaces[id];
        const words = <T id={`settings.list-places.${id}`}>{name}</T>;
        return (
          <li key={id}>
            {opensFor(to, actor)
              ? <Link className="list-used-in__chip tap-target" to={to}>{words}<ArrowUpRight size={12} aria-hidden="true" /></Link>
              : <span className="list-used-in__chip">{words}</span>}
          </li>
        );
      })}
    </ul>
  );
}
