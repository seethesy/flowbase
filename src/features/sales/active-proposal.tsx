import { useState } from "react";
import { Button, ErrorText } from "../../components/shared";
import { usePermissions } from "../../app/permissions";
import { T } from "../../app/copy";
import { proposalsApi } from "../../services/proposals";
import "./active-proposal.css";

// Each event has one Active proposal, the one that drives its
// status, its Event details Proposal button and its BEO. It wears a green
// "Active" pill; the event's other proposals offer "Make active" in their row
// actions and on their proposal page.
// The proposal page's header says "Active proposal".
export function ActiveProposalBadge({ header = false }: { header?: boolean }) {
  return header
    ? <span className="status-pill status-pill--success proposal-active" data-testid="active-proposal-badge"><T id="proposals.active.badge-header">Active proposal</T></span>
    : <span className="status-pill status-pill--success proposal-active"><T id="proposals.active.badge">Active</T></span>;
}

export function MakeActiveButton({ proposal, onChanged, header = false }: {
  proposal: { id: string; title: string; active: boolean };
  onChanged: () => void;
  // The proposal page's header shows it in green, as in the mockup.
  header?: boolean;
}) {
  const { can } = usePermissions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (proposal.active || !can("proposals.write")) return null;
  const activate = async () => {
    setBusy(true);
    setError("");
    try {
      await proposalsApi.activate(proposal.id);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return <span className="proposal-make-active-wrap" data-row-control>
    <Button variant="outline" disabled={busy}
      className={header ? "proposal-make-active proposal-make-active--header" : "proposal-make-active"}
      aria-label={`Make ${proposal.title} the active proposal`} onClick={() => void activate()}>
      <T id="proposals.active.make-active">Make active</T>
    </Button>
    <ErrorText message={error} />
  </span>;
}
