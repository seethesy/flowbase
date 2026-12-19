import { useState } from "react";
import {
  isOpenProposal,
  type ProposalDetail,
  type ProposalStage,
} from "../../../shared/proposals";
import type { PaymentMethod } from "../../../shared/payments";
import { T } from "../../app/copy";
import { Button, ErrorText, FormField, UploadField } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { proposalsApi } from "../../services/proposals";
import { uploadAttachment } from "../../services/attachments";
import { useUploadError } from "../common/upload-error";
import { ClosingConfirm } from "../events/unsent-check";

// The proposal's Status (its stage) as the header's
// colored bubble. Choosing a status opens the form it needs: P Sent asks when
// it went out and how, Closing may name the payment method, Closed
// asks for the signed contract, Lost asks why. P Creation and Negotiation have
// no form. Signed (Closed) and Lost proposals show the bubble only.
export const proposalStatusChoices = ["p_creation", "p_sent", "negotiation", "closing", "closed", "lost"] as const satisfies readonly ProposalStage[];
export type ProposalStatusForm = "p_sent" | "closing" | "closed" | "lost" | null;
export const proposalStatusForm = (stage: ProposalStage): ProposalStatusForm =>
  stage === "p_sent" || stage === "closing" || stage === "closed" || stage === "lost" ? stage : null;

const today = () => new Date().toISOString().slice(0, 10);

export function ProposalStatusControl({ proposal: p, canWrite, run, onChanged }: {
  proposal: ProposalDetail;
  canWrite: boolean;
  run: (change: () => Promise<ProposalDetail>) => Promise<boolean>;
  onChanged: () => void;
}) {
  const [form, setForm] = useState<ProposalStatusForm>(null);
  if (!canWrite || !isOpenProposal(p.stage)) return <StatusPill status={p.stage} data-testid="proposal-status" />;
  const choose = (stage: ProposalStage) => {
    if (stage === p.stage) return;
    const needs = proposalStatusForm(stage);
    if (needs) return setForm(needs);
    void run(() => proposalsApi.changeStage(p.id, { stage, reason: "" }));
  };
  const close = () => setForm(null);
  return (
    <>
      <StatusSelect label="Proposal status" value={p.stage} options={proposalStatusChoices} onChange={(value) => choose(value as ProposalStage)} />
      {form === "p_sent" && <SentForm proposal={p} run={run} onClose={close} />}
      {form === "closing" && (
        <ClosingConfirm onCancel={close} onConfirm={(paymentMethod: PaymentMethod | null) => {
          close();
          void run(() => proposalsApi.changeStage(p.id, { stage: "closing", reason: "", paymentMethod }));
        }} />
      )}
      {form === "closed" && <ContractForm proposal={p} onClose={close} onSaved={() => { close(); onChanged(); }} />}
      {form === "lost" && <LostForm proposal={p} run={run} onClose={close} />}
    </>
  );
}

function SentForm({ proposal: p, run, onClose }: { proposal: ProposalDetail; run: (change: () => Promise<ProposalDetail>) => Promise<boolean>; onClose: () => void }) {
  const [sentAt, setSentAt] = useState(today);
  const [method, setMethod] = useState<"email" | "google_docs" | "other">("email");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onClose} size="md" title={<T id="proposal-status.sent.title">Record the proposal as sent</T>}
      actions={<>
        <Button variant="outline" type="button" onClick={onClose}><T id="proposal-status.cancel">Cancel</T></Button>
        <Button type="submit" form="proposal-sent-form" disabled={busy} data-usage="proposal.send"><T id="proposal-status.sent.save">Save</T></Button>
      </>}>
      <form id="proposal-sent-form" className="proposal-status-form" onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        if (await run(() => proposalsApi.recordSent(p.id, { sentAt: new Date(`${sentAt}T12:00:00`).toISOString(), method }))) onClose();
        setBusy(false);
      }}>
        <FormField label={<T id="proposal-status.sent.date">Sent date</T>}><input type="date" required value={sentAt} onChange={(event) => setSentAt(event.target.value)} /></FormField>
        <FormField label={<T id="proposal-status.sent.method">How it was sent</T>}>
          <Dropdown aria-label="How it was sent" value={method} onChange={(event) => setMethod(event.target.value as typeof method)}>
            <option value="email">Email</option>
            <option value="google_docs">Google Docs</option>
            <option value="other">Other</option>
          </Dropdown>
        </FormField>
      </form>
    </Dialog>
  );
}

function LostForm({ proposal: p, run, onClose }: { proposal: ProposalDetail; run: (change: () => Promise<ProposalDetail>) => Promise<boolean>; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onClose} size="md" tone="danger" title={<T id="proposal-status.lost.title">Mark this proposal Lost?</T>}
      description={<T id="event-proposals.proposal-drawer.marking-this-proposal-lost-is">Marking this proposal Lost is final. If the event has no other open or signed proposal, the event moves to Lost too.</T>}
      actions={<>
        <Button variant="outline" type="button" onClick={onClose}><T id="proposal-status.cancel">Cancel</T></Button>
        <Button variant="destructive" type="submit" form="proposal-lost-form" disabled={busy}><T id="event-proposals.proposal-drawer.mark-lost">Mark lost</T></Button>
      </>}>
      <form id="proposal-lost-form" className="proposal-status-form" onSubmit={async (event) => {
        event.preventDefault();
        if (!reason.trim()) return setError("Enter why the proposal was lost.");
        setBusy(true);
        if (await run(() => proposalsApi.changeStage(p.id, { stage: "lost", reason }))) onClose();
        setBusy(false);
      }}>
        <FormField label={<T id="event-proposals.proposal-drawer.why-was-it-lost">Why was it lost? *</T>}>
          <textarea value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} />
        </FormField>
        <ErrorText message={error} />
      </form>
    </Dialog>
  );
}

// The signed contract: signing records the booking and moves
// the proposal to Closed.
function ContractForm({ proposal: p, onClose, onSaved }: { proposal: ProposalDetail; onClose: () => void; onSaved: () => void }) {
  const uploadError = useUploadError();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [contractDate, setContractDate] = useState(today);
  const [clientSigner, setClientSigner] = useState("");
  const [salespersonSigner, setSalespersonSigner] = useState("");
  const [cardOnFile, setCardOnFile] = useState(false);
  const [cardLast4, setCardLast4] = useState("");
  const [contractFile, setContractFile] = useState<File | null>(null);
  const [noFullCard, setNoFullCard] = useState(false);
  return (
    <Dialog open onClose={onClose} size="md" title={<T id="event-proposals.proposal-drawer.record-signed-contract">Record signed contract</T>}
      actions={<>
        <Button variant="outline" type="button" onClick={onClose}><T id="proposal-status.cancel">Cancel</T></Button>
        <Button type="submit" form="proposal-contract-form" disabled={busy || Boolean(contractFile && !noFullCard)}>
          <T id="event-proposals.proposal-drawer.record-booking">Record booking</T>
        </Button>
      </>}>
      <form id="proposal-contract-form" className="proposal-status-form" onSubmit={async (event) => {
        event.preventDefault();
        if (!p.sentAt) return setError("Record the proposal as sent before its signed contract.");
        if (contractFile && !noFullCard) return setError("Confirm the PDF shows no full card number.");
        if (cardLast4 && !/^\d{4}$/.test(cardLast4)) return setError("Enter exactly four digits.");
        setError("");
        setBusy(true);
        try {
          const attachment = contractFile ? await uploadAttachment(contractFile, { recordType: "lead", recordId: p.leadId, group: "contract" }) : null;
          await proposalsApi.recordContract(p.id, {
            signedAt: new Date(`${contractDate}T12:00:00Z`).toISOString(), clientSigner, salespersonSigner,
            cardOnFile, cardLast4: cardLast4 || null, attachmentId: attachment?.id ?? null,
            noFullCardNumberConfirmed: noFullCard,
          });
          onSaved();
        } catch (cause) {
          setError(uploadError(cause));
        } finally {
          setBusy(false);
        }
      }}>
        <FormField label={<T id="event-proposals.proposal-drawer.client-signed-date">Client signed date</T>}><input type="date" required value={contractDate} onChange={(event) => setContractDate(event.target.value)} /></FormField>
        <FormField label={<T id="event-proposals.proposal-drawer.client-signer">Client signer</T>}><input required value={clientSigner} onChange={(event) => setClientSigner(event.target.value)} /></FormField>
        <FormField label={<T id="event-proposals.proposal-drawer.salesperson-signer">Salesperson signer</T>}><input required value={salespersonSigner} onChange={(event) => setSalespersonSigner(event.target.value)} /></FormField>
        <label><RoundCheck checked={cardOnFile} onChange={(event) => { setCardOnFile(event.target.checked); if (!event.target.checked) setCardLast4(""); }} /><T id="event-proposals.proposal-drawer.card-on-file">{" Card on file"}</T></label>
        {cardOnFile && <FormField label={<T id="event-proposals.proposal-drawer.card-last-4">Card last 4</T>}><input inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={cardLast4} onChange={(event) => setCardLast4(event.target.value)} /></FormField>}
        <UploadField heading={<T id="event-proposals.proposal-drawer.signed-contract-pdf-optional">Signed contract PDF (optional)</T>}
          label="Signed contract PDF" accept=".pdf,application/pdf" files={contractFile ? [contractFile] : []}
          onFiles={(files) => setContractFile(files[0] ?? null)} />
        {contractFile && <label><RoundCheck checked={noFullCard} onChange={(event) => setNoFullCard(event.target.checked)} /><T id="event-proposals.proposal-drawer.i-confirm-the-pdf-shows">{" I confirm the PDF shows no full card number"}</T></label>}
        <ErrorText message={error} />
      </form>
    </Dialog>
  );
}
