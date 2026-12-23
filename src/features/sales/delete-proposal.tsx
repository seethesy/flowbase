import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button, ConfirmationDialog } from "../../components/shared";
import { T } from "../../app/copy";
import { proposalsApi } from "../../services/proposals";

// Delete on a proposal, behind a confirm dialog naming it. Shown only
// to the Admin and the record's salesperson (canDelete). Deleting archives it
// with its versions; Company settings › History restores it. A signed or BEO'd proposal
// is refused for anyone but an Admin, and the dialog shows why.
export function DeleteProposalButton({
  proposal,
  onDeleted,
}: {
  proposal: { id: string; title: string; canDelete: boolean };
  onDeleted: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  if (!proposal.canDelete) return null;
  // Clicks and keys (also from the dialog, a portal) stay out of an openable row.
  return <span className="proposal-delete" onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => event.stopPropagation()}>
    <Button variant="destructive-outline" aria-label={`Delete ${proposal.title}`} onClick={() => setConfirming(true)}>
      <Trash2 size={14} aria-hidden /><T id="proposals.delete.button">Delete</T>
    </Button>
    {confirming && <DeleteProposalDialog proposal={proposal} onClose={() => setConfirming(false)} onDeleted={onDeleted} />}
  </span>;
}

// The confirm itself, also opened from the proposal page's More menu.
export function DeleteProposalDialog({ proposal, onClose, onDeleted }: {
  proposal: { id: string; title: string };
  onClose: () => void;
  onDeleted: () => void;
}) {
  return <ConfirmationDialog
    open
    onClose={onClose}
    title={<T id="proposals.delete.title">Delete proposal?</T>}
    confirmLabel={<T id="proposals.delete.confirm">Delete proposal</T>}
    onConfirm={async () => {
      await proposalsApi.remove(proposal.id);
      onClose();
      onDeleted();
    }}
  >
    <T id="proposals.delete.body" values={{ title: proposal.title }}>
      {"\"{title}\" and all its versions will be deleted. An Admin can restore it from Company settings › History."}
    </T>
  </ConfirmationDialog>;
}
