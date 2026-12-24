import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button, ConfirmationDialog } from "../../components/shared";
import { T, useCopy } from "../../app/copy";
import { proposalsApi } from "../../services/proposals";

// Delete on a proposal, behind a confirm dialog naming it. Shown only
// to the Admin and the record's salesperson (canDelete). Deleting archives it
// with its versions; Company settings › History restores it. A signed or BEO'd proposal
// is refused for anyone but an Admin, and the dialog shows why.
export function DeleteProposalButton({
  proposal,
  onDeleted,
  icon = false,
}: {
  proposal: { id: string; title: string; canDelete: boolean };
  onDeleted: () => void;
  // Just the red trash can, named on hover: a row of a lead's Proposals card.
  icon?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const iconName = useCopy("proposals.delete.icon", "Delete Proposal");
  if (!proposal.canDelete) return null;
  // Clicks and keys (also from the dialog, a portal) stay out of an openable row.
  return <span className="proposal-delete" onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => event.stopPropagation()}>
    {icon ? (
      <Button variant="destructive-ghost" size="icon" aria-label={iconName} title={iconName} onClick={() => setConfirming(true)}>
        <Trash2 size={16} aria-hidden />
      </Button>
    ) : (
      <Button variant="destructive-outline" aria-label={`Delete ${proposal.title}`} onClick={() => setConfirming(true)}>
        <Trash2 size={14} aria-hidden /><T id="proposals.delete.button">Delete</T>
      </Button>
    )}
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
    confirmLabel={<T id="proposals.delete.confirm">Delete Proposal</T>}
    onConfirm={async () => {
      await proposalsApi.remove(proposal.id);
      onClose();
      onDeleted();
    }}
  >
    <T id="proposals.delete.body" values={{ title: proposal.title }}>
      {"\"{title}\" and all its versions will be deleted. An Admin can restore it from Company Settings › History."}
    </T>
  </ConfirmationDialog>;
}
