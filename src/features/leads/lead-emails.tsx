import { useId, useState } from "react";
import { ChevronDown, ChevronRight, CircleCheck, CircleX, Clock, Flag, Mail, Send, Undo2, type LucideIcon } from "lucide-react";
import {
  clientEmailResendSchema,
  clientEmailStatusLabels,
  resendableStatuses,
  type ClientEmail,
  type ClientEmailStatus,
} from "../../../shared/client-emails";
import { formatBusinessDateTime } from "../../../shared/time";
import { joined, LabelT, T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { AddField, AppDialog, Button, EmptyState, ErrorText, LoadingSkeleton, Section, showToast } from "../../components/shared";
import { rowOpenProps } from "../../components/shared/row-open";
import { RoundCheck } from "../../components/ui/round-check";
import { clientEmailsApi } from "../../services/client-emails";
import { ApiRequestError } from "../../services/core";
import "./lead-emails.css";

// The lead page's Emails card: every email the app sent to the lead's client,
// newest first, each with what became of it. A row opens to the subject and
// the message as it was sent; one that bounced or failed can be sent again to
// a corrected address by whoever may change the lead. The list follows the
// delivery reports as they arrive.

type SentStatus = Exclude<ClientEmailStatus, "skipped">;
// A status tag's colour and icon; the word beside them says the status.
const statusLook: Record<SentStatus, { tone: "success" | "info" | "neutral" | "error"; icon: LucideIcon }> = {
  queued: { tone: "neutral", icon: Clock },
  sent: { tone: "info", icon: Send },
  delivered: { tone: "success", icon: CircleCheck },
  bounced: { tone: "error", icon: Undo2 },
  complained: { tone: "error", icon: Flag },
  failed: { tone: "error", icon: CircleX },
};
// The statuses whose reason an opened row shows.
const reasonStatuses: readonly ClientEmailStatus[] = ["bounced", "failed", "complained"];

const StatusName = ({ status }: { status: ClientEmailStatus }) =>
  <LabelT id="labels.client-email-status" value={status}>{clientEmailStatusLabels[status]}</LabelT>;

// A reason as it reads after "Bounced: " or "Not sent: ": its first word in
// lower case, unless that word is written in capitals.
const afterColon = (reason: string) => (/^[A-Z][a-z]/.test(reason) ? reason.charAt(0).toLowerCase() + reason.slice(1) : reason);

const addressProblem = (to: string) => {
  const checked = clientEmailResendSchema.shape.to.safeParse(to);
  return checked.success ? "" : checked.error.issues[0]?.message ?? "Enter a valid email address.";
};

export function LeadEmailsSection({ leadId, onAddressSaved }: {
  leadId: string;
  // A resend saved the corrected address to the client, which the page shows too.
  onAddressSaved?: () => void;
}) {
  const list = useResource(["lead-emails", leadId], () => clientEmailsApi.forLead(leadId));
  const [resending, setResending] = useState<ClientEmail | null>(null);
  const title = <T id="lead-emails.card.title">Emails</T>;
  if (list.error) return <Section title={title}><ErrorText message={list.error} /></Section>;
  if (!list.data) return <LoadingSkeleton />;
  // The new email shows at once, on top; the list is then read again.
  const sent = (email: ClientEmail, saved: boolean) => {
    setResending(null);
    list.update((rows) => [email, ...rows.filter((row) => row.id !== email.id)]);
    list.reload();
    showToast({ check: true, lead: <T id="lead-emails.resend.done">Email sent again</T>, text: email.to });
    if (saved) onAddressSaved?.();
  };
  return (
    <Section title={title}>
      {list.data.length ? (
        <ul className="lead-email-list">
          {list.data.map((email) => <EmailRow key={email.id} email={email} onResend={() => setResending(email)} />)}
        </ul>
      ) : (
        <EmptyState icon={Mail} title={<T id="lead-emails.card.none">No emails sent yet.</T>} />
      )}
      {resending && <ResendDialog key={resending.id} leadId={leadId} email={resending} onClose={() => setResending(null)} onSent={sent} />}
    </Section>
  );
}

function EmailRow({ email, onResend }: { email: ClientEmail; onResend: () => void }) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const skipped = email.status === "skipped";
  const reason = email.reason.trim();
  // An email that was never written has nothing to open.
  const opens = Boolean(email.subject || email.body);
  const toggle = () => setOpen((now) => !now);
  const resends = email.canResend && resendableStatuses.includes(email.status);
  const look = skipped ? null : statusLook[email.status as SentStatus];
  const Icon = look?.icon;
  const Arrow = open ? ChevronDown : ChevronRight;
  const tested = email.test && <span className="pill pill--neutral"><T id="lead-emails.row.test">Test</T></span>;
  return (
    <li className={["lead-email", opens && "lead-email--openable", skipped && "lead-email--quiet"].filter(Boolean).join(" ")}
      aria-label={email.label} data-status={email.status} {...(opens ? rowOpenProps(toggle) : {})}>
      <div className="lead-email-head">
        <div className="lead-email-title">
          {opens ? (
            <button type="button" className="lead-email-label" aria-expanded={open} aria-controls={open ? detailId : undefined} onClick={toggle}>
              <Arrow size={14} aria-hidden />
              <span>{email.label}</span>
            </button>
          ) : (
            <p className="lead-email-label">{email.label}</p>
          )}
          {tested}
        </div>
        {look && Icon && (
          <span className={`status-pill status-pill--${look.tone} lead-email-status`}>
            <Icon size={12} aria-hidden />
            <StatusName status={email.status} />
          </span>
        )}
      </div>
      <div className="lead-email-sub">
        <p className="lead-email-meta">
          {joined([
            skipped
              ? reason ? <T id="lead-emails.row.not-sent" values={{ reason: afterColon(reason) }}>{"Not sent: {reason}"}</T> : <StatusName status="skipped" />
              : email.to && <T id="lead-emails.row.to" values={{ to: email.to }}>{"To {to}"}</T>,
            formatBusinessDateTime(email.createdAt),
            email.startedByName ?? <T id="lead-emails.row.automatic">Automatic</T>,
          ])}
        </p>
        {resends && (
          <Button type="button" variant="outline" className="lead-email-resend" onClick={onResend}>
            <T id="lead-emails.row.fix-and-resend">Fix and resend</T>
          </Button>
        )}
      </div>
      {opens && open && (
        // Reading or selecting the message doesn't fold the row.
        <div id={detailId} className="lead-email-detail" data-row-control>
          {reason && reasonStatuses.includes(email.status) && (
            <p className="lead-email-reason">
              <T id="lead-emails.detail.reason" values={{ status: <StatusName status={email.status} />, reason: afterColon(reason) }}>{"{status}: {reason}"}</T>
            </p>
          )}
          <dl className="lead-email-sent">
            <dt><T id="lead-emails.detail.subject">Subject</T></dt>
            <dd>{email.subject}</dd>
            <dt><T id="lead-emails.detail.message">Message</T></dt>
            <dd className="lead-email-body">{email.body}</dd>
          </dl>
        </div>
      )}
    </li>
  );
}

// Fix and resend: the address to correct, whether to keep it on the client,
// and Resend. A refusal stays in the dialog, under the address when it is
// about the address.
function ResendDialog({ leadId, email, onClose, onSent }: {
  leadId: string;
  email: ClientEmail;
  onClose: () => void;
  onSent: (email: ClientEmail, saved: boolean) => void;
}) {
  const [to, setTo] = useState(email.to);
  const [saveToClient, setSaveToClient] = useState(false);
  // Nothing is marked wrong before the first press.
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<{ field: boolean; message: string } | null>(null);
  const formId = useId();
  const inputId = useId();
  const errorId = useId();
  const problem = addressProblem(to);
  const fieldError = (tried && problem) || (refused?.field ? refused.message : "");
  const submit = async () => {
    setTried(true);
    if (problem || sending) return;
    setSending(true);
    setRefused(null);
    try {
      // A new id for each press, so a press sent twice makes one email.
      const sent = await clientEmailsApi.resend(leadId, email.id, { to: to.trim(), saveToClient, requestId: crypto.randomUUID() });
      onSent(sent, saveToClient);
    } catch (cause) {
      setRefused({ field: cause instanceof ApiRequestError && cause.status === 400, message: (cause as Error).message });
    } finally {
      setSending(false);
    }
  };
  return (
    <AppDialog
      open
      onClose={onClose}
      title={<T id="lead-emails.resend.title">Fix and resend</T>}
      description={email.label}
      actions={<>
        <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
          <T id="lead-emails.resend.cancel">Cancel</T>
        </Button>
        <Button type="submit" form={formId} disabled={sending}>
          {sending ? <T id="lead-emails.resend.sending">Sending…</T> : <T id="lead-emails.resend.resend">Resend</T>}
        </Button>
      </>}
    >
      <form id={formId} noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <AddField label={<T id="lead-emails.resend.address">Email address</T>} htmlFor={inputId} error={fieldError} errorId={errorId}>
          <input id={inputId} type="email" autoComplete="off" value={to} aria-invalid={Boolean(fieldError)} aria-describedby={fieldError ? errorId : undefined}
            onChange={(event) => { setTo(event.target.value); setRefused(null); }} />
        </AddField>
        <label className="add-form__check">
          <RoundCheck checked={saveToClient} onChange={(event) => setSaveToClient(event.target.checked)} />
          <T id="lead-emails.resend.save-to-client">Save this address to the client</T>
        </label>
        <ErrorText message={refused && !refused.field ? refused.message : ""} />
      </form>
    </AppDialog>
  );
}
