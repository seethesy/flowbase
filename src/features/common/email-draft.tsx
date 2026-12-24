import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Copy, Mail, SquareArrowOutUpRight } from "lucide-react";
import {
  bodyText,
  fillText,
  gmailComposeUrl,
  missingFields,
  previewParts,
  emailAudienceOf,
  type EmailFill,
  type EmailTarget,
  type EmailTemplate,
} from "../../../shared/email-templates";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { confirmDialog } from "../../components/shared/dialog";
import { Button, DetailDrawer, ErrorText, FormPlaceholder } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { emailTemplatesApi } from "../../services/email-templates";
import "./email-draft.css";

// Email on the event and lead pages. A centered card, ready to write in: To is
// filled, Subject and Message are blank. A Clients template is optional;
// picking one fills them in from the event or lead (an empty field shows as "[Event date]",
// highlighted in the preview). Then Open in Gmail (its compose window, in a new
// tab) or Copy. Nothing is sent from the app. Each draft is noted in the
// event's or lead's communication log.
// The same button on an influencer's page offers the Influencers
// templates, fills the influencer's name and handle, and notes the draft in
// the influencer's activity. The picker lists the person's own templates
// (My templates) first, then the company's.

// Who may draft one: a Clients template needs Clients read, an Influencers one
// Marketing read. A record page's More › Email checks the same.
export const emailPermission = (target: EmailTarget) => (emailAudienceOf(target) === "clients" ? "clients.read" : "marketing.read");

export function EmailButton(target: EmailTarget) {
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  if (!can(emailPermission(target))) return null;
  return <>
    <Button variant="outline" onClick={() => setOpen(true)}><Mail size={14} aria-hidden /><T id="email-draft.open">Email</T></Button>
    {open && <EmailDraftCard target={target} onClose={() => setOpen(false)} />}
  </>;
}

type Written = { subject: string; body: string };
const draftFrom = (template: EmailTemplate, fill: EmailFill): Written => ({
  subject: fillText(template.subject, fill.values),
  body: fillText(bodyText(template.body), fill.values),
});

// The filled text with every missing field marked.
export function FilledPreview({ text }: { text: string }) {
  return <>{previewParts(text).map((part, index) => part.missing
    ? <mark key={index} className="email-missing">{part.text}</mark>
    : <span key={index}>{part.text}</span>)}</>;
}

export function EmailDraftCard({ target, onClose }: { target: EmailTarget; onClose: () => void }) {
  const { can } = usePermissions();
  const client = useQueryClient();
  const audience = emailAudienceOf(target);
  const targetId = target.influencerId ?? target.leadId ?? target.eventId;
  const templates = useResource(["email-templates", audience], () => emailTemplatesApi.list(audience));
  const fill = useResource(["email-fill", target.leadId ? "lead" : audience, targetId], () => emailTemplatesApi.fill(target));
  const [templateId, setTemplateId] = useState("");
  // To as typed; until then it is the event's, lead's or influencer's own address.
  const [to, setTo] = useState<string | null>(null);
  const [written, setWritten] = useState<Written>({ subject: "", body: "" });
  // What the last template filled in: a template replaces that without asking.
  const filled = useRef<Written | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const logged = useRef(new Set<string>());
  const noTemplate = useCopy("email-draft.no-template", "No template");
  const mineGroup = useCopy("email-draft.group.mine", "My Templates");
  const companyGroup = useCopy("email-draft.group.company", "Company Templates");
  // My templates first, then the company's. Others' personal templates (sent
  // to the Admin for Settings) aren't drafted from.
  const offered = [
    ...(templates.data ?? []).filter((one) => one.group === "mine"),
    ...(templates.data ?? []).filter((one) => one.group === "company"),
  ];
  const template = offered.find((one) => one.id === templateId) ?? null;

  const draft = { to: to ?? fill.data?.to ?? "", ...written };
  const hasText = Boolean(written.subject.trim() || written.body.trim());
  const typed = hasText && (written.subject !== filled.current?.subject || written.body !== filled.current?.body);

  const pick = async (id: string) => {
    if (id === templateId) return;
    const chosen = offered.find((one) => one.id === id);
    // Back to No template: the text stays.
    if (chosen && fill.data) {
      if (typed && !(await confirmDialog({
        title: <T id="email-draft.replace.title">Replace what you wrote?</T>,
        body: <T id="email-draft.replace.body" values={{ template: chosen.name }}>{"{template} replaces the subject and message."}</T>,
        confirmLabel: <T id="email-draft.replace.yes">Yes, Replace It</T>,
        cancelLabel: <T id="email-draft.replace.no">No, Keep It</T>,
      }))) return;
      filled.current = draftFrom(chosen, fill.data);
      setWritten(filled.current);
    }
    setTemplateId(id);
    setNotice("");
  };
  const set = (key: keyof Written, value: string) => setWritten((current) => ({ ...current, [key]: value }));
  // Logged once per template, and once without one: "Email drafted from
  // Proposal sent", "Email drafted: <subject>".
  const canNote = audience === "clients" ? can("clients.write") : can("marketing.read");
  const noteUse = async () => {
    if (!canNote || logged.current.has(templateId)) return;
    logged.current.add(templateId);
    try {
      await (template ? emailTemplatesApi.used(template.id, target) : emailTemplatesApi.drafted(target, written.subject));
      if (target.influencerId) void client.invalidateQueries({ queryKey: ["influencer-activity", target.influencerId] });
      else void client.invalidateQueries({ queryKey: target.leadId ? ["communications", "leadId", target.leadId] : ["communications", "eventId", target.eventId] });
    } catch (cause) {
      logged.current.delete(templateId);
      setError((cause as Error).message);
    }
  };
  const gmail = hasText ? gmailComposeUrl(draft) : null;
  const missing = missingFields(`${draft.subject}\n${draft.body}`);
  const openGmail = () => {
    if (!gmail) return;
    window.open(gmail, "_blank", "noopener,noreferrer");
    void noteUse();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText([draft.subject.trim() && `Subject: ${draft.subject}`, draft.body].filter(Boolean).join("\n\n"));
      setNotice("Copied. Paste it into your email.");
      void noteUse();
    } catch {
      setError("Couldn't copy. Select the text and copy it yourself.");
    }
  };

  const loading = !templates.data || !fill.data;
  return (
    <DetailDrawer open card="lg" onClose={onClose}
      title={<T id="email-draft.title">Draft an Email</T>}
      description={target.leadId
        ? <T id="email-draft.description-lead">Write your email, or pick a template to fill it in from this lead. Then send it from Gmail.</T>
        : audience === "clients"
        ? <T id="email-draft.description">Write your email, or pick a template to fill it in from this event. Then send it from Gmail.</T>
        : <T id="email-draft.description-influencer">Write your email, or pick a template to fill it in from this influencer. Then send it from Gmail.</T>}
      footer={<>
        {hasText && !gmail && <span className="form-actions__note"><T id="email-draft.too-long">Too long for a Gmail link. Copy it instead.</T></span>}
        <Button variant="outline" type="button" disabled={!hasText} onClick={() => void copy()}><Copy size={14} aria-hidden /><T id="email-draft.copy">Copy</T></Button>
        <Button type="button" disabled={!gmail} onClick={openGmail}><SquareArrowOutUpRight size={14} aria-hidden /><T id="email-draft.gmail">Open in Gmail</T></Button>
      </>}>
      <ErrorText message={templates.error || fill.error || error} />
      {loading ? (!templates.error && !fill.error && <FormPlaceholder labels={[<T key="template" id="email-draft.template">Template</T>,
        <T key="to" id="email-draft.to">To</T>, <T key="subject" id="email-draft.subject">Subject</T>, <T key="body" id="email-draft.body">Message</T>]} />) : (
        <div className="email-draft">
          <label className="form-field">
            <span><T id="email-draft.template">Template</T></span>
            <Dropdown aria-label="Template" value={templateId}
              options={[{ value: "", label: noTemplate, text: noTemplate },
                ...offered.map((one) => ({ value: one.id, label: one.name, text: one.name, group: one.group === "mine" ? mineGroup : companyGroup }))]}
              onChange={(event) => void pick(event.target.value)} />
          </label>
          {!offered.length && <p className="muted"><T id="email-draft.no-templates">No email templates yet. They're made in Company Settings › Templates.</T></p>}
          <label className="form-field">
            <span><T id="email-draft.to">To</T></span>
            <input type="email" value={draft.to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <label className="form-field">
            <span><T id="email-draft.subject">Subject</T></span>
            <input value={draft.subject} onChange={(event) => set("subject", event.target.value)} />
          </label>
          <label className="form-field">
            <span><T id="email-draft.body">Message</T></span>
            <textarea rows={10} value={draft.body} onChange={(event) => set("body", event.target.value)} />
          </label>
          {/* What a template's fields came to; plain typing needs no preview. */}
          {hasText && (template || missing.length > 0) && (
            <section className="email-draft-preview" aria-label="Preview">
              <h3><T id="email-draft.preview">Preview</T></h3>
              {missing.length > 0 && (
                <p className="email-draft-missing" role="note">
                  <T id="email-draft.missing" values={{ count: missing.length }}>{"{count} field(s) have no value. They're highlighted: type them in before you send."}</T>
                </p>
              )}
              <p className="email-draft-subject"><strong><FilledPreview text={draft.subject} /></strong></p>
              <div className="email-draft-body"><FilledPreview text={draft.body} /></div>
            </section>
          )}
          {notice && <p role="status">{notice}</p>}
        </div>
      )}
    </DetailDrawer>
  );
}
