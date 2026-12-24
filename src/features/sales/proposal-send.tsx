import { useEffect, useRef, useState } from "react";
import { Check, Download, Paperclip, Send } from "lucide-react";
import { proposalSendInputSchema, type ProposalSendResult } from "../../../shared/client-emails";
import { missingFields } from "../../../shared/email-templates";
import type { ProposalDetail } from "../../../shared/proposals";
import { businessToday, formatBusinessDate } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { queryClient } from "../../app/queryClient";
import { usageStep } from "../../app/usage";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, FormPlaceholder, showToast } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { putToStorage } from "../../services/attachments";
import { clientEmailsApi } from "../../services/client-emails";
import { ApiRequestError } from "../../services/core";
import { useUploadError } from "../common/upload-error";
import { saveBlob } from "../documents/export/download";
import { proposalFileName } from "../documents/export/file-names";
import "./proposal-send.css";

// Send proposal: the proposal page's main button and its dialog. The app emails
// the current version's PDF to the client, once, and marks the proposal Sent.
// Only a press of Send sends: saving or uploading a version sends nothing.

export const proposalSendKey = (proposalId: string) => ["proposal-send", proposalId];

// "Dec 12", with its year when that is not this one.
const shortDate = (value: string) => {
  const full = formatBusinessDate(value);
  const year = `, ${businessToday().slice(0, 4)}`;
  return full.endsWith(year) ? full.slice(0, -year.length) : full;
};

// The header's main action. With no saved version it is greyed out and says
// what is missing; once the current version went out it reads "Sent Dec 12",
// and sending it again is under More.
export function SendProposalButton({ proposal, onSend }: {
  proposal: Pick<ProposalDetail, "sentAt" | "currentVersion">;
  onSend: () => void;
}) {
  const noVersion = useCopy("proposal-send.no-version", "Add a version before it can be sent");
  if (proposal.sentAt)
    return (
      <span className="proposal-sent" data-testid="proposal-sent">
        <Check size={14} aria-hidden /><T id="proposal-send.sent-on" values={{ date: shortDate(proposal.sentAt) }}>{"Sent {date}"}</T>
      </span>
    );
  const missing = !proposal.currentVersion;
  return (
    <Button type="button" disabled={missing} title={missing ? noVersion : undefined} onClick={onSend}>
      <Send size={14} aria-hidden /><T id="proposal-send.button">Send proposal</T>
    </Button>
  );
}

const fields = proposalSendInputSchema.shape;
const problemOf = (field: (typeof fields)["to" | "subject" | "message"], value: string) => {
  const result = field.safeParse(value);
  return result.success ? "" : result.error.issues[0].message;
};
// The server answered that it sent nothing; anything else may have gone through.
const refused = (cause: unknown) => cause instanceof ApiRequestError && cause.status < 500;

type Draft = { to: string; subject: string; message: string };

export function SendProposalDialog({ proposal, again, pdf, fileTitle, onClose, onSent }: {
  proposal: Pick<ProposalDetail, "id" | "sentAt">;
  // "Send again…": a deliberate second email of a version that already went out.
  again: boolean;
  // That version's PDF, as the page has it.
  pdf: (versionId: string) => Promise<Blob>;
  // What a downloaded PDF is named after.
  fileTitle: string;
  onClose: () => void;
  // The proposal as the send left it.
  onSent: (result: ProposalSendResult) => void;
}) {
  const uploadError = useUploadError();
  const key = proposalSendKey(proposal.id);
  const send = useResource(key, () => clientEmailsApi.proposalSend(proposal.id), { skipOutdated: true });
  // Each opening starts from the client's address and the template as they are then.
  useEffect(() => () => { void queryClient.invalidateQueries({ queryKey: proposalSendKey(proposal.id) }); }, [proposal.id]);
  // What the person typed; until then, what the dialog opened with.
  const [typed, setTyped] = useState<Partial<Draft>>({});
  const [tried, setTried] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // One send at a time, however fast Send is pressed.
  const sending = useRef(false);
  // This press of Send. It keeps its name until the server answers, so a press
  // repeated after a lost connection sends one email.
  const press = useRef<string | null>(null);
  // The PDF is uploaded once, however often a refused send is tried again.
  const uploaded = useRef<{ versionId: string; uploadId: string; size: number } | null>(null);

  const data = send.data;
  const version = data?.version ?? null;
  const draft: Draft = { to: typed.to ?? data?.to ?? "", subject: typed.subject ?? data?.subject ?? "", message: typed.message ?? data?.message ?? "" };
  const set = (name: keyof Draft, value: string) => setTyped((current) => ({ ...current, [name]: value }));
  const problems = {
    to: problemOf(fields.to, draft.to),
    subject: problemOf(fields.subject, draft.subject),
    message: problemOf(fields.message, draft.message),
  };
  const shown = (name: keyof Draft) => (tried ? problems[name] : "");
  const unfilled = missingFields(`${draft.subject}\n${draft.message}`);

  // Why the app can't send it, when it can't: the download is offered instead.
  const blocked = !data ? null
    : data.setup === "not_set_up" ? <T id="proposal-send.not-set-up">Client email is not set up yet.</T>
    : !data.enabled ? <T id="proposal-send.switched-off">Proposal emails are switched off in Company settings.</T>
    : null;
  const sendable = Boolean(data && version && !blocked);

  const upload = async (versionId: string) => {
    if (uploaded.current?.versionId !== versionId) {
      const file = await pdf(versionId);
      const ticket = await clientEmailsApi.proposalSendPdf(proposal.id, { versionId, size: file.size });
      await putToStorage(ticket.url, ticket.headers, file);
      uploaded.current = { versionId, uploadId: ticket.uploadId, size: file.size };
    }
    return { uploadId: uploaded.current.uploadId, size: uploaded.current.size };
  };

  const submit = async () => {
    if (sending.current || !version || !sendable) return;
    setTried(true);
    if (problems.to || problems.subject || problems.message) return;
    sending.current = true;
    setError("");
    setBusy(true);
    try {
      const to = draft.to.trim();
      const attached = version.pdfStored ? undefined : await upload(version.id);
      press.current ??= crypto.randomUUID();
      const result = await clientEmailsApi.sendProposal(proposal.id, {
        versionId: version.id, to, subject: draft.subject, message: draft.message, requestId: press.current, again,
        ...(attached && { upload: attached }),
      });
      press.current = null;
      void queryClient.invalidateQueries({ queryKey: ["lead-emails"] });
      usageStep("proposal.sent", { kind: "proposal", id: proposal.id });
      showToast({ check: true, lead: <T id="proposal-send.done" values={{ email: to }}>{"Proposal sent to {email}"}</T> });
      onSent(result);
      onClose();
    } catch (cause) {
      if (refused(cause)) press.current = null;
      setError(uploadError(cause));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const download = async () => {
    if (!version || downloading) return;
    setError("");
    setDownloading(true);
    try {
      saveBlob(await pdf(version.id), proposalFileName(fileTitle, version.number, "pdf"));
    } catch (cause) {
      setError(uploadError(cause));
    } finally {
      setDownloading(false);
    }
  };

  const cancel = <Button variant="outline" type="button" onClick={onClose}><T id="proposal-send.cancel">Cancel</T></Button>;

  return (
    <Dialog open onClose={onClose} size="md" title={<T id="proposal-send.title">Send proposal</T>}
      actions={sendable ? <>
        {cancel}
        <Button type="submit" form="proposal-send-form" disabled={busy} aria-busy={busy || undefined}>
          <Send size={14} aria-hidden />{busy ? <T id="proposal-send.sending">Sending…</T> : <T id="proposal-send.send">Send</T>}
        </Button>
      </> : <>
        {cancel}
        {blocked && version && (
          <Button type="button" disabled={downloading} aria-busy={downloading || undefined} onClick={() => void download()}>
            <Download size={14} aria-hidden /><T id="proposal-send.download">Download PDF</T>
          </Button>
        )}
      </>}>
      {!data ? (send.error ? <ErrorText message={send.error} /> : (
        <FormPlaceholder labels={[<T key="to" id="proposal-send.to">To</T>, <T key="subject" id="proposal-send.subject">Subject</T>, <T key="message" id="proposal-send.message">Message</T>]} />
      )) : (
        <form id="proposal-send-form" className="proposal-send" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          {blocked && <p role="note">{blocked}</p>}
          {again && sendable && proposal.sentAt && (
            <p role="note"><T id="proposal-send.again-note" values={{ date: shortDate(proposal.sentAt) }}>{"This version was already sent on {date}. Sending it again emails the client another copy."}</T></p>
          )}
          {version ? (
            <p className="proposal-send__what">
              <span><T id="proposal-send.version" values={{ number: version.number, date: shortDate(version.savedAt) }}>{"Version {number} · saved {date}"}</T></span>
              {sendable && <span className="proposal-send__attached"><Paperclip size={14} aria-hidden /><T id="proposal-send.pdf-attached">PDF attached</T></span>}
            </p>
          ) : !blocked && <p role="note"><T id="proposal-send.no-version">Add a version before it can be sent</T></p>}
          {sendable && <>
            {data.setup === "test" && <p className="proposal-send__note" role="note"><T id="proposal-send.test-mode">Test mode: this email goes only to the shared inbox.</T></p>}
            <div className="proposal-send__field">
              <label className="form-field">
                <span><T id="proposal-send.to">To</T></span>
                <input type="email" autoComplete="off" value={draft.to} onChange={(event) => set("to", event.target.value)}
                  aria-invalid={Boolean(shown("to")) || undefined} aria-describedby={shown("to") ? "proposal-send-to-problem" : undefined} />
              </label>
              {shown("to") && <p className="proposal-send__problem" id="proposal-send-to-problem" role="alert">{shown("to")}</p>}
            </div>
            <div className="proposal-send__field">
              <label className="form-field">
                <span><T id="proposal-send.subject">Subject</T></span>
                <input maxLength={300} value={draft.subject} onChange={(event) => set("subject", event.target.value)}
                  aria-invalid={Boolean(shown("subject")) || undefined} aria-describedby={shown("subject") ? "proposal-send-subject-problem" : undefined} />
              </label>
              {shown("subject") && <p className="proposal-send__problem" id="proposal-send-subject-problem" role="alert">{shown("subject")}</p>}
            </div>
            <div className="proposal-send__field">
              <label className="form-field">
                <span><T id="proposal-send.message">Message</T></span>
                <textarea rows={9} maxLength={20_000} value={draft.message} onChange={(event) => set("message", event.target.value)}
                  aria-invalid={Boolean(shown("message")) || undefined} aria-describedby={shown("message") ? "proposal-send-message-problem" : undefined} />
              </label>
              {shown("message") && <p className="proposal-send__problem" id="proposal-send-message-problem" role="alert">{shown("message")}</p>}
            </div>
            <p className="proposal-send__note">
              {data.templateName
                ? <T id="proposal-send.template" values={{ name: data.templateName }}>{"Filled in from the company template {name}. What you change here is sent with this email only."}</T>
                : <T id="proposal-send.no-template">The company has no template for this email, so write the subject and message here.</T>}
            </p>
            {unfilled.length > 0 && (
              <p className="proposal-send__note" role="note">
                <T id="proposal-send.unfilled" values={{ fields: unfilled.map((label) => `[${label}]`).join(", ") }}>{"The template had no value for {fields}. Type it in before you send."}</T>
              </p>
            )}
            <p><T id="proposal-send.sends-once">Sends once. The proposal is marked Sent.</T></p>
          </>}
          <ErrorText message={error} />
        </form>
      )}
    </Dialog>
  );
}
