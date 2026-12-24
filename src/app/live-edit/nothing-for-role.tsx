import { Link, useLocation } from "react-router-dom";
import { T } from "../copy";
import { firstVisiblePage } from "../navigation";
import { usePermissions } from "../permissions";
import { Button } from "../../components/ui/button";

// A page this role may open but whose every part is hidden from it
// (or whose code shows nothing to it): says so, with a link to the role's
// dashboard (its first page when the Admin hid the Dashboard from it), instead
// of a blank page. Admins choose what each role sees in Company settings › Navigation.
export function NothingForRole() {
  const { actor } = usePermissions();
  const { pathname } = useLocation();
  const home = firstVisiblePage(actor) ?? "/";
  return (
    <section className="panel nothing-for-role" data-testid="nothing-for-role">
      <h2><T id="shared.nothing-for-role.title">Nothing here for your role</T></h2>
      <p><T id="shared.nothing-for-role.description">This page has no parts shown to your role.</T></p>
      {home !== pathname && (
        <Button asChild variant="outline">
          <Link to={home}><T id="shared.nothing-for-role.dashboard">Go to My Dashboard</T></Link>
        </Button>
      )}
    </section>
  );
}
