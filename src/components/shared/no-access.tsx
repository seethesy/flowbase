import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Lock } from "lucide-react";
import { T } from "../../app/copy";
import { useNavigationTrail } from "../../app/navigation-trail";
import { Button } from "../ui/button";
import { ErrorText } from "./error-text";

// A record the viewer's role can't open (the API answered 403). A
// short page with a Back button to where they came from (the navigation
// trail, else `backTo`), and the request reference in a small grey line for
// support, instead of a red error line.
export function NoAccess({ title, reference, backTo }: { title: ReactNode; reference?: string; backTo: string }) {
  const previous = useNavigationTrail().at(-1);
  return (
    <section className="panel no-access" data-testid="no-access">
      <span className="no-access__icon" aria-hidden="true"><Lock size={18} /></span>
      <h2>{title}</h2>
      <p><T id="shared.no-access.ask-admin">Ask an Admin if you need it.</T></p>
      <Button asChild variant="outline">
        <Link to={previous?.to ?? backTo} state={previous?.state}><ArrowLeft size={14} aria-hidden="true" /><T id="shared.no-access.back">Back</T></Link>
      </Button>
      {reference && (
        <p className="no-access__reference">
          <T id="shared.no-access.reference" values={{ reference }}>{"Reference {reference}"}</T>
        </p>
      )}
    </section>
  );
}

// A record page's failed load: the no-access page for a 403, and
// the error line (ErrorText) for anything else. `trail` is the page's back
// link row, kept above the error line. `unseen`: the API answers 404 for a
// record this person may not see, so that reads as no access too.
export function RecordLoadError({ load, title, backTo, trail, unseen = false }: {
  load: { error?: string; errorStatus?: number; errorReference?: string };
  title: ReactNode;
  backTo: string;
  trail?: ReactNode;
  unseen?: boolean;
}) {
  if (load.errorStatus === 403 || (unseen && load.errorStatus === 404)) return <NoAccess title={title} reference={load.errorReference} backTo={backTo} />;
  return <>{trail}<ErrorText message={load.error} /></>;
}
