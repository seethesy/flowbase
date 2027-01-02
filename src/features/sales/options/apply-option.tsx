import { useState } from "react";
import type { AppliedOption, ProposalOption, ProposalOptions } from "../../../../shared/proposal-options";
import { T } from "../../../app/copy";
import { Button, ErrorText } from "../../../components/shared";
import { Dialog } from "../../../components/shared/dialog";
import { isStale } from "../../../components/stale-reload";
import { proposalsApi } from "../../../services/proposals";
import { PriceChange } from "./comparison-table";
import { amountText } from "./options-view";

// Apply to Proposal: what the new version is made from, both totals and what stays
// as it is. What is confirmed is the option and the version on screen; when either
// changed meanwhile nothing is made and the page shows them as they are now.
export function ApplyOption({ view, current, option, onClose, onApplied, onStale }: {
  view: ProposalOptions;
  current: NonNullable<ProposalOptions["current"]>;
  option: ProposalOption;
  onClose: () => void;
  onApplied: (applied: AppliedOption) => void;
  onStale: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      onApplied(await proposalsApi.applyOption(view.proposalId, option.id, { revision: option.revision, versionId: current.versionId }));
    } catch (cause) {
      const { message } = cause as Error;
      if (isStale(cause)) return onStale(message);
      setError(message);
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={() => !busy && onClose()}
      title={<T id="proposal-options.apply.title" values={{ number: view.nextVersion, name: option.name }}>{"Make Proposal v{number} (draft) from {name}?"}</T>}
      actions={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}><T id="proposal-options.apply.cancel">Cancel</T></Button>
          <Button ownSound disabled={busy} aria-busy={busy || undefined} onClick={() => void apply()}>
            {busy ? <T id="proposal-options.apply.making">Making…</T> : <T id="proposal-options.apply.confirm">Make Draft</T>}
          </Button>
        </>
      }>
      <dl className="option-apply">
        <div><dt><T id="proposal-options.apply.current" values={{ number: current.number }}>{"Total of v{number}"}</T></dt><dd>{amountText(current.totalCents)}</dd></div>
        <div><dt><T id="proposal-options.apply.next" values={{ number: view.nextVersion }}>{"Total of v{number} (New)"}</T></dt><dd>{amountText(option.totalCents)}</dd></div>
        <div><dt><T id="proposal-options.table.change">Price Change</T></dt><dd><PriceChange cents={option.changeCents} /></dd></div>
      </dl>
      {option.guestCount !== null && option.guestCount !== view.lead.guestCount && (
        <p><T id="proposal-options.apply.guests" values={{ count: option.guestCount }}>{"The lead's guest count becomes {count}."}</T></p>
      )}
      <p><T id="proposal-options.apply.stays" values={{ number: current.number }}>{"v{number} stays as it is. Nothing is sent to the client."}</T></p>
      <ErrorText message={error} />
    </Dialog>
  );
}
