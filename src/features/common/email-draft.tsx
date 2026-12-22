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
import { Button, DetailDrawer, ErrorText, FormPlaceholder } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { emailTemplatesApi } from "../../services/email-templates";
import "./email-draft.css";

// Email on the event page and the lead card. A centered card: pick a
// Clients template, the fields fill in from the event (an empty one shows as
// "[Event date]", highlighted in the preview), edit the text, then Open in
// Gmail (its compose window, in a new tab) or Copy. Nothing is sent from the
// app. Each draft is noted in the event's communication log.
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

type Draft = { to: string; subject: string; body: string };
export const draftFrom = (template: EmailTemplate, fill: EmailFill): Draft => ({
  to: fill.to,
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
  const targetId = target.influencerId ?? target.eventId;
  const templates = useResource(["email-templates", audience], () => emailTemplatesApi.list(audience));
  const fill = useResource(["email-fill", audience, targetId], () => emailTemplatesApi.fill(target));
  const [templateId, setTemplateId] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const logged = useRef(new Set<string>());
  const pickPlaceholder = useCopy("email-draft.pick", "Pick a template");
  const mineGroup = useCopy("email-draft.group.mine", "My templates");
  const companyGroup = useCopy("email-draft.group.company", "Company templates");
  // My templates first, then the company's. Others' personal templates (sent
  // to the Admin for Settings) aren't drafted from.
  const offered = [
    ...(templates.data ?? []).filter((one) => one.group === "mine"),
    ...(templates.data ?? []).filter((one) => one.group === "company"),
  ];
  const template = offered.find((one) => one.id === templateId) ?? null;

  const pick = (id: string) => {
    const chosen = offered.find((one) => one.id === id);
    setTemplateId(id);
    setNotice("");
    if (chosen && fill.data) setDraft(draftFrom(chosen, fill.data));
  };
  const set = (key: keyof Draft, value: string) => setDraft((current) => (current ? { ...current, [key]: value } : current));
  // Logged once per template: "Email drafted from Proposal sent".
  const canNote = audience === "clients" ? can("clients.write") : can("marketing.read");
  const noteUse = async () => {
    if (!template || !canNote || logged.current.has(template.id)) return;
    logged.current.add(template.id);
    try {
      await emailTemplatesApi.used(template.id, target);
      if (target.influencerId) void client.invalidateQueries({ queryKey: ["influencer-activity", target.influencerId] });
      else void client.invalidateQueries({ queryKey: ["communications", "eventId", target.eventId] });
    } catch (cause) {
      logged.current.delete(template.id);
      setError((cause as Error).message);
    }
  };
  const gmail = draft ? gmailComposeUrl(draft) : null;
  const missing = draft ? missingFields(`${draft.subject}\n${draft.body}`) : [];
  const openGmail = () => {
    if (!gmail) return;
    window.open(gmail, "_blank", "noopener,noreferrer");
    void noteUse();
  };
  const copy = async () => {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(`Subject: ${draft.subject}\n\n${draft.body}`);
      setNotice("Copied. Paste it into your email.");
      void noteUse();
    } catch {
      setError("Couldn't copy. Select the text and copy it yourself.");
    }
  };

  const loading = !templates.data || !fill.data;
  return (
    <DetailDrawer open card="lg" onClose={onClose}
      title={<T id="email-draft.title">Draft an email</T>}
      description={audience === "clients"
        ? <T id="email-draft.description">Pick a template. The fields fill in from this event; edit anything before you send it from Gmail.</T>
        : <T id="email-draft.description-influencer">Pick a template. The fields fill in from this influencer; type the event details, then send it from Gmail.</T>}
      footer={<>
        {draft && !gmail && <span className="form-actions__note"><T id="email-draft.too-long">Too long for a Gmail link. Copy it instead.</T></span>}
        <Button variant="outline" type="button" disabled={!draft} onClick={() => void copy()}><Copy size={14} aria-hidden /><T id="email-draft.copy">Copy</T></Button>
        <Button type="button" disabled={!gmail} onClick={openGmail}><SquareArrowOutUpRight size={14} aria-hidden /><T id="email-draft.gmail">Open in Gmail</T></Button>
      </>}>
      <ErrorText message={templates.error || fill.error || error} />
      {loading ? (!templates.error && !fill.error && <FormPlaceholder labels={[<T key="template" id="email-draft.template">Template</T>,
        <T key="to" id="email-draft.to">To</T>, <T key="subject" id="email-draft.subject">Subject</T>, <T key="body" id="email-draft.body">Message</T>]} />) : (
        <div className="email-draft">
          <label className="form-field">
            <span><T id="email-draft.template">Template</T></span>
            <Dropdown aria-label="Template" value={templateId} placeholder={pickPlaceholder}
              options={offered.map((one) => ({ value: one.id, label: one.name, text: one.name, group: one.group === "mine" ? mineGroup : companyGroup }))}
              onChange={(event) => pick(event.target.value)} />
          </label>
          {!offered.length && <p className="muted"><T id="email-draft.no-templates">No email templates yet. They're made in Company settings › Templates.</T></p>}
          {draft && <>
            <label className="form-field">
              <span><T id="email-draft.to">To</T></span>
              <input type="email" value={draft.to} onChange={(event) => set("to", event.target.value)} />
            </label>
            <label className="form-field">
              <span><T id="email-draft.subject">Subject</T></span>
              <input value={draft.subject} onChange={(event) => set("subject", event.target.value)} />
            </label>
            <label className="form-field">
              <span><T id="email-draft.body">Message</T></span>
              <textarea rows={10} value={draft.body} onChange={(event) => set("body", event.target.value)} />
            </label>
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
            {notice && <p role="status">{notice}</p>}
          </>}
        </div>
      )}
    </DetailDrawer>
  );
}
