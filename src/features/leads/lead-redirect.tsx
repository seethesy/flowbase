import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { TrailBackLink } from "../../app/navigation-trail";
import { leadsApi } from "../../services/leads";
import { useResource } from "../../app/useResource";
import { ErrorText, LoadingSkeleton } from "../../components/shared";
import { T } from "../../app/copy";

// Every record opens the Event page. /leads/:id (old links, saved
// bookmarks, notifications) finds the record, by its id or a pre-lead
// id, and opens /events/:id in its place.
export function LeadRedirect() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const lead = useResource(["leads", id, "redirect"], () => leadsApi.get(id));
  const to = lead.data?.id;
  useEffect(() => {
    if (to) navigate(`/events/${to}`, { replace: true });
  }, [to, navigate]);
  if (lead.error)
    return (
      <>
        <TrailBackLink to="/leads">
          <T id="lead-detail.lead-detail.all-leads">← All leads</T>
        </TrailBackLink>
        <ErrorText message={lead.error} />
      </>
    );
  return <LoadingSkeleton />;
}
