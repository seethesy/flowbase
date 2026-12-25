import { useRef, useState, type ReactNode } from "react";
import { useNavigate } from "../../app/use-navigate";
import { sentMethods, type RecordContractInput, type ProposalSentInput, type StatusRecordsInput } from "../../../shared/contracts";
import type { EventStatus } from "../../../shared/core-records";
import { hasEventAt, leadOpens, leadStatusForEvent, type Lead, type LeadStatus, type LostDetails } from "../../../shared/leads";
import { paymentMethodLabels, paymentMethods, type PaymentMethod } from "../../../shared/payments";
import { primaryProposal, proposalPath, type ProposalDetail } from "../../../shared/proposals";
import { utcToBusinessTime } from "../../../shared/time";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { usageStep } from "../../app/usage";
import { Button, ErrorText, FormField, UploadField } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { uploadAttachment } from "../../services/attachments";
import { leadsApi } from "../../services/leads";
import { paymentsApi } from "../../services/payments";
import { proposalsApi } from "../../services/proposals";
import { useUploadError } from "../common/upload-error";
import { LostForm } from "./lost-details";
import "./lead-move.css";

// What a person's move of one lead asks, the same wherever its status is
// picked: the lead page, the lead and pipeline lists, and its event's status
// (Pending and Confirmed move the lead to Closing and Closed).
//   Lost     what is known of the loss (lost-details.tsx), none of it required.
//   Closing  the payment method, if known.
//   P Sent   when the Active proposal went out, and how.
//   Closed   first, when no payment is recorded, whether to go on; then the
//            signed contract of the Active proposal (with its sent date while
//            it has none).
// The answers are saved with the move, in one change. A lead with no proposal
// moves with nothing recorded, and so does one whose proposal has nothing to
// record (no version yet) once the person says so. A check that can't be made
// never holds a move back.

export type LeadMoveAnswers = { reason?: string; lost?: LostDetails; paymentMethod?: PaymentMethod | null } & StatusRecordsInput;
type Save = (answers: LeadMoveAnswers) => Promise<void>;
type Asked = { leadId: string; save: Save };
// The leads marked Lost: one, as it was when asked (null when it couldn't be
// loaded), or several at once.
export type LostLead = Pick<Lead, "assignedSalespersonId" | "salespeople">;
export type LostTarget = { name: string; lead: Lead | null } | { leads: readonly LostLead[] };
type Step =
  | { kind: "lost"; target: LostTarget; save: Save; cancel: () => void }
  | (Asked & { kind: "closing" })
  | (Asked & { kind: "payment"; page: string; next: Step | null })
  | (Asked & { kind: "no-version"; proposalId: string })
  | (Asked & { kind: "sent"; proposal: ProposalDetail })
  | (Asked & { kind: "contract"; proposal: ProposalDetail });

const quietly = <R,>(load: () => Promise<R>) => load().catch(() => null);
const proposalToRecord = async (leadId: string) => {
  const proposal = primaryProposal(await proposalsApi.listForLead(leadId));
  return proposal ? proposalsApi.get(proposal.id) : null;
};
// What a move to Closed looks at: the lead's event, its payments and the
// contracts already signed on it.
const closingFacts = async (leadId: string) => {
  const lead = await leadsApi.get(leadId);
  const { event } = lead;
  const [payments, contracts] = await Promise.all([
    event && !event.canceled ? paymentsApi.get(event.id) : null,
    event ? quietly(() => proposalsApi.contracts(event.id)) : [],
  ]);
  return { page: leadOpens(lead), paid: Boolean(payments?.payments.length), contracts: contracts ?? [] };
};

export function useLeadMove(onError: (message: string) => void): {
  // Asks what moving the lead needs, then calls `save` with the answers; not at
  // all when the person backs out.
  move: (lead: { id: string; name: string }, to: LeadStatus, save: Save) => Promise<void>;
  // The same for a change of an event's status, when it moves the event's lead.
  moveEvent: (event: { leadId?: string | null; internal?: boolean; title: string }, to: EventStatus, save: Save) => Promise<void>;
  // What several leads marked Lost at once share, asked once; null when the
  // person backs out.
  askLost: (leads: readonly LostLead[]) => Promise<LeadMoveAnswers | null>;
  // The question a move is waiting on; render it once on the screen.
  dialog: ReactNode;
} {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step | null>(null);
  const close = () => setStep(null);
  const report = (work: Promise<void>) => work.catch((cause: unknown) => onError((cause as Error).message));
  const askLost = (leads: readonly LostLead[]) => new Promise<LeadMoveAnswers | null>((resolve) => {
    const settle = (answers: LeadMoveAnswers | null) => { close(); resolve(answers); };
    setStep({ kind: "lost", target: { leads }, save: async (answers) => settle(answers), cancel: () => settle(null) });
  });

  const move = async (lead: { id: string; name: string }, to: LeadStatus, save: Save) => {
    const asked: Asked = { leadId: lead.id, save };
    if (to === "lost") {
      const target = { name: lead.name || "Unnamed lead", lead: await quietly(() => leadsApi.get(lead.id)) };
      return setStep({ kind: "lost", target, save: async (answers) => { await save(answers); close(); }, cancel: close });
    }
    if (to === "closing") return setStep({ ...asked, kind: "closing" });
    if (to !== "p_sent" && to !== "closed") return report(save({}));
    const [proposal, facts] = await Promise.all([
      can("proposals.write") ? quietly(() => proposalToRecord(lead.id)) : null,
      to === "closed" ? quietly(() => closingFacts(lead.id)) : null,
    ]);
    const current = proposal?.versions.find((version) => version.current);
    const signed = facts?.contracts.some((contract) => contract.versionId === current?.id);
    const form: Step | null = !proposal ? null
      : !current ? { ...asked, kind: "no-version", proposalId: proposal.id }
      : to === "p_sent" ? { ...asked, kind: "sent", proposal }
      : can("bookings.record") && !signed ? { ...asked, kind: "contract", proposal } : null;
    if (facts && !facts.paid) return setStep({ ...asked, kind: "payment", page: facts.page, next: form });
    if (form) return setStep(form);
    await report(save({}));
  };

  const moveEvent = async (event: { leadId?: string | null; internal?: boolean; title: string }, to: EventStatus, save: Save) => {
    const status = event.internal || !event.leadId ? null : leadStatusForEvent(to);
    const lead = status && event.leadId ? await quietly(() => leadsApi.get(event.leadId!)) : null;
    // The lead is there already (a Finished event reopened), or it stays where
    // it is (a canceled event brought back): nothing to ask.
    if (!status || !lead || lead.status === status || !hasEventAt(lead.status)) return report(save({}));
    await move({ id: lead.id, name: event.title }, status, save);
  };

  // Saves with a form's answers; a refusal shows in the form, which stays open.
  const saveForm = (asked: Asked & { proposal: ProposalDetail }) => async (records: StatusRecordsInput) => {
    await asked.save(records);
    if (records.sent) usageStep("proposal.sent", { kind: "proposal", id: asked.proposal.id });
    close();
  };
  // The move with nothing (more) to record.
  const goOn = (asked: Asked, answers: LeadMoveAnswers = {}) => { close(); void report(asked.save(answers)); };

  const dialog = !step ? null
    : step.kind === "lost" ? <LostForm target={step.target} onCancel={step.cancel} onSave={step.save} />
    : step.kind === "closing" ? <ClosingConfirm onCancel={close} onConfirm={(paymentMethod) => goOn(step, { paymentMethod })} />
    : step.kind === "payment" ? (
      <Dialog open onClose={close} role="alertdialog" size="sm"
        title={<T id="events.unsent-alert.payment">The payment for this lead has not been sent. Proceed?</T>}
        actions={<>
          <Button variant="ghost" onClick={close}><T id="events.unsent-alert.dismiss">Dismiss</T></Button>
          <Button variant="outline" onClick={() => (step.next ? setStep(step.next) : goOn(step))}>
            <T id="events.unsent-alert.already-sent">Already Sent</T>
          </Button>
          <Button onClick={() => { close(); navigate(step.page); }}>
            <T id="events.unsent-alert.send">Yes, Send</T>
          </Button>
        </>} />
    ) : step.kind === "no-version" ? (
      <Dialog open onClose={close} role="alertdialog" size="md"
        title={<T id="lead-move.no-version.title">The proposal has no version yet</T>}
        description={<T id="lead-move.no-version.body">There is nothing to record as sent or signed. Add a version to the proposal first, or move the lead without recording anything.</T>}
        actions={<>
          <Button variant="outline" onClick={close}><T id="proposal-status.cancel">Cancel</T></Button>
          <Button variant="outline" onClick={() => goOn(step)}><T id="lead-move.no-version.move">Move Without Recording</T></Button>
          <Button onClick={() => { close(); navigate(proposalPath(step.proposalId)); }}><T id="lead-detail.proposal.open">Open Proposal</T></Button>
        </>} />
    ) : step.kind === "sent" ? <SentForm proposal={step.proposal} onCancel={close} onSave={saveForm(step)} />
    : <ContractForm proposal={step.proposal} leadId={step.leadId} onCancel={close} onSave={saveForm(step)} />;
  return { move, moveEvent, askLost, dialog };
}

// "Move to Closing?" with an optional payment method.
function ClosingConfirm({ onConfirm, onCancel }: { onConfirm: (paymentMethod: PaymentMethod | null) => void; onCancel: () => void }) {
  const [method, setMethod] = useState<PaymentMethod | "">("");
  return (
    <Dialog open onClose={onCancel} role="alertdialog" size="md"
      title={<T id="events.closing-confirm.title">Move to Closing?</T>}
      actions={<>
        <Button variant="outline" onClick={onCancel}><T id="events.closing-confirm.cancel">Cancel</T></Button>
        <Button onClick={() => onConfirm(method || null)}><T id="events.closing-confirm.confirm">Confirm</T></Button>
      </>}>
      <label className="lead-move-method">
        <span><T id="events.closing-confirm.payment-method">Payment Method</T></span>
        <Dropdown aria-label="Payment Method" value={method} onChange={(event) => setMethod(event.target.value as PaymentMethod | "")}>
          <option value="">—</option>
          {paymentMethods.map((value) => <option key={value} value={value}>{paymentMethodLabels[value]}</option>)}
        </Dropdown>
      </label>
    </Dialog>
  );
}

type SentMethod = (typeof sentMethods)[number];
type SentDraft = { date: string; method: SentMethod };
const today = () => utcToBusinessTime(new Date()).date;
// What is on record already, else sent today by email.
const sentDraftOf = (proposal: ProposalDetail): SentDraft => ({
  date: proposal.sentAt ? utcToBusinessTime(new Date(proposal.sentAt)).date : today(),
  method: sentMethods.find((method) => method === proposal.sentMethod) ?? "email",
});
const noon = (date: string) => new Date(`${date}T12:00:00`).toISOString();
const sentInput = (draft: SentDraft): ProposalSentInput => ({ sentAt: noon(draft.date), method: draft.method });

function SentFields({ draft, onChange }: { draft: SentDraft; onChange: (draft: SentDraft) => void }) {
  return <>
    <FormField label={<T id="proposal-status.sent.date">Sent Date</T>}>
      <input type="date" required value={draft.date} onChange={(event) => onChange({ ...draft, date: event.target.value })} />
    </FormField>
    <FormField label={<T id="proposal-status.sent.method">How It Was Sent</T>}>
      <Dropdown aria-label="How It Was Sent" value={draft.method} onChange={(event) => onChange({ ...draft, method: event.target.value as SentMethod })}>
        <option value="email">Email</option>
        <option value="google_docs">Google Docs</option>
        <option value="other">Other</option>
      </Dropdown>
    </FormField>
  </>;
}

type FormProps = { proposal: ProposalDetail; onCancel: () => void; onSave: (records: StatusRecordsInput) => Promise<void> };

function SentForm({ proposal, onCancel, onSave }: FormProps) {
  const [draft, setDraft] = useState(() => sentDraftOf(proposal));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onClose={onCancel} size="md" title={<T id="proposal-status.sent.title">Record the Proposal As Sent</T>}
      description={<T id="lead-move.sent.proposal" values={{ title: proposal.title }}>{"Saved on {title}, the lead's Active Proposal."}</T>}
      actions={<>
        <Button variant="outline" type="button" onClick={onCancel}><T id="proposal-status.cancel">Cancel</T></Button>
        <Button shortcut="save" type="submit" form="lead-sent-form" disabled={busy} data-usage="proposal.send"><T id="proposal-status.sent.save">Save</T></Button>
      </>}>
      <form id="lead-sent-form" className="lead-move-form" onSubmit={async (event) => {
        event.preventDefault();
        setError("");
        setBusy(true);
        try { await onSave({ sent: sentInput(draft) }); }
        catch (cause) { setError((cause as Error).message); }
        finally { setBusy(false); }
      }}>
        <SentFields draft={draft} onChange={setDraft} />
        <ErrorText message={error} />
      </form>
    </Dialog>
  );
}

function ContractForm({ proposal, leadId, onCancel, onSave }: FormProps & { leadId: string }) {
  const uploadError = useUploadError();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(() => (proposal.sentAt ? null : sentDraftOf(proposal)));
  const [signedOn, setSignedOn] = useState(today);
  const [clientSigner, setClientSigner] = useState("");
  const [salespersonSigner, setSalespersonSigner] = useState("");
  const [cardOnFile, setCardOnFile] = useState(false);
  const [cardLast4, setCardLast4] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [noFullCard, setNoFullCard] = useState(false);
  // The file is uploaded once, however often a refused save is tried again.
  const uploaded = useRef<{ file: File; id: string } | null>(null);
  const attachmentId = async () => {
    if (!file) return null;
    if (uploaded.current?.file !== file)
      uploaded.current = { file, id: (await uploadAttachment(file, { recordType: "lead", recordId: leadId, group: "contract" })).id };
    return uploaded.current.id;
  };
  const submit = async () => {
    if (file && !noFullCard) return setError("Confirm the PDF shows no full card number.");
    if (cardLast4 && !/^\d{4}$/.test(cardLast4)) return setError("Enter exactly four digits.");
    setError("");
    setBusy(true);
    try {
      const contract: RecordContractInput = {
        signedAt: new Date(`${signedOn}T12:00:00Z`).toISOString(), clientSigner, salespersonSigner,
        cardOnFile, cardLast4: cardLast4 || null, attachmentId: await attachmentId(), noFullCardNumberConfirmed: noFullCard,
      };
      await onSave({ ...(sent && { sent: sentInput(sent) }), contract });
    } catch (cause) {
      setError(uploadError(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onCancel} size="md" title={<T id="event-proposals.proposal-drawer.record-signed-contract">Record Signed Contract</T>}
      description={<T id="lead-move.contract.proposal" values={{ title: proposal.title }}>{"Saved with {title}, the lead's Active Proposal."}</T>}
      actions={<>
        <Button variant="outline" type="button" onClick={onCancel}><T id="proposal-status.cancel">Cancel</T></Button>
        <Button type="submit" form="lead-contract-form" disabled={busy || Boolean(file && !noFullCard)}>
          <T id="event-proposals.proposal-drawer.record-booking">Record Booking</T>
        </Button>
      </>}>
      <form id="lead-contract-form" className="lead-move-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        {/* Only a sent proposal is signed. */}
        {sent && <SentFields draft={sent} onChange={setSent} />}
        <FormField label={<T id="event-proposals.proposal-drawer.client-signed-date">Client Signed Date</T>}><input type="date" required value={signedOn} onChange={(event) => setSignedOn(event.target.value)} /></FormField>
        <FormField label={<T id="event-proposals.proposal-drawer.client-signer">Client Signer</T>}><input required value={clientSigner} onChange={(event) => setClientSigner(event.target.value)} /></FormField>
        <FormField label={<T id="event-proposals.proposal-drawer.salesperson-signer">Salesperson Signer</T>}><input required value={salespersonSigner} onChange={(event) => setSalespersonSigner(event.target.value)} /></FormField>
        <label><RoundCheck checked={cardOnFile} onChange={(event) => { setCardOnFile(event.target.checked); if (!event.target.checked) setCardLast4(""); }} /><T id="event-proposals.proposal-drawer.card-on-file">{" Card on File"}</T></label>
        {cardOnFile && <FormField label={<T id="event-proposals.proposal-drawer.card-last-4">Card Last 4</T>}><input inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={cardLast4} onChange={(event) => setCardLast4(event.target.value)} /></FormField>}
        <UploadField heading={<T id="event-proposals.proposal-drawer.signed-contract-pdf-optional">Signed Contract PDF (Optional)</T>}
          label="Signed Contract PDF" accept=".pdf,application/pdf" files={file ? [file] : []}
          onFiles={(files) => setFile(files[0] ?? null)} />
        {file && <label><RoundCheck checked={noFullCard} onChange={(event) => setNoFullCard(event.target.checked)} /><T id="event-proposals.proposal-drawer.i-confirm-the-pdf-shows">{" I confirm the PDF shows no full card number"}</T></label>}
        <ErrorText message={error} />
      </form>
    </Dialog>
  );
}
