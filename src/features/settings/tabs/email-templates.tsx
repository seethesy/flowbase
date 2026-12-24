import { useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import {
  emailAudienceLabels,
  emailAudiences,
  emailFieldLabels,
  emailFieldsFor,
  fieldToken,
  type EmailAudience,
  type EmailField,
  type EmailTemplate,
  type EmailTemplateGroup,
} from "../../../../shared/email-templates";
import { T, useCopy } from "../../../app/copy";
import { usePermissions } from "../../../app/permissions";
import type { Action } from "../../../../shared/policy";
import { companySettingsLink } from "../../../../shared/settings-tabs";
import { useResource } from "../../../app/useResource";
import { Button, DetailDrawer, ErrorText, LoadingSkeleton, confirmDialog } from "../../../components/shared";
import { RichTextEditor } from "../../../components/rich-text/RichTextEditor";
import { emptyRichText, type RichTextDoc } from "../../../components/rich-text/extensions";
import { Dropdown } from "../../../components/ui/Dropdown";
import { RoundCheck } from "../../../components/ui/round-check";
import { emailTemplatesApi } from "../../../services/email-templates";
import { useSaveState } from "./common";
import "../../common/email-draft.css";

// Company settings › Templates › Email templates. Company templates are kept
// by the Admin and Sales Managers (Clients, email_templates.manage) and by
// anyone who may change Marketing (Influencers, marketing.write); everyone who
// drafts an audience's emails keeps personal templates beside them (My
// templates) and may Make my copy of a company one. The Admin also sees
// everyone's personal templates (Others' templates), read-only, and may Make
// company template from one.

// The audiences the person may keep templates for: those whose emails they draft.
export const emailTemplateAudiences = (can: (action: Action) => boolean): EmailAudience[] =>
  emailAudiences.filter((audience) => can(audience === "clients" ? "clients.read" : "marketing.read") || can(companyAction(audience)));
const companyAction = (audience: EmailAudience): Action => (audience === "clients" ? "email_templates.manage" : "marketing.write");
// The audiences whose company templates the person keeps.
export const companyEmailAudiences = (can: (action: Action) => boolean): EmailAudience[] =>
  emailAudiences.filter((audience) => can(companyAction(audience)));

type Start = Pick<EmailTemplate, "name" | "audience" | "subject" | "body" | "shared">;
type Editing = { template: EmailTemplate } | { start: Start | null };

// The address that opens one template's editor here (Automated emails links
// each email to its template this way).
const EDIT_PARAM = "email-template";
export const emailTemplateEditLink = (id: string) => `${companySettingsLink("templates")}?${EDIT_PARAM}=${encodeURIComponent(id)}`;

export function EmailTemplatesSection() {
  const { can } = usePermissions();
  const audiences = emailTemplateAudiences(can);
  const company = companyEmailAudiences(can);
  const list = useResource(["email-templates"], () => emailTemplatesApi.list());
  const [editingState, setEditingState] = useState<Editing | null>(null);
  // ?email-template=<id> opens that template's editor, over one already open,
  // when the person may edit it; closing the editor clears it.
  const [params, setParams] = useSearchParams();
  const asked = list.data?.find((one) => one.id === params.get(EDIT_PARAM) && one.canEdit);
  const editing: Editing | null = asked ? { template: asked } : editingState;
  const setEditing = (next: Editing | null) => {
    setEditingState(next);
    if (!next && params.has(EDIT_PARAM)) setParams((now) => {
      const updated = new URLSearchParams(now);
      updated.delete(EDIT_PARAM);
      return updated;
    }, { replace: true });
  };
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  if (!audiences.length) return null;
  const groups: { group: EmailTemplateGroup; title: ReactNode }[] = [
    { group: "mine", title: <T id="email-templates.group.mine">My templates</T> },
    { group: "company", title: <T id="email-templates.group.company">Company templates</T> },
    // Only the Admin is sent others' personal templates.
    ...(can("settings.manage") ? [{ group: "others" as const, title: <T id="email-templates.group.others">Others' templates</T> }] : []),
  ];
  const promote = async (one: EmailTemplate) => {
    setBusy(one.id);
    setError("");
    try {
      await emailTemplatesApi.promote(one.id);
      list.reload();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  };
  const audienceNote = (one: EmailTemplate) => (audiences.length > 1 ? <>{" · "}{emailAudienceLabels[one.audience]}</> : null);
  return (
    <section className="email-templates" aria-label="Email templates">
      <div className="email-templates-head">
        <div>
          <h2><T id="email-templates.title">Email templates</T></h2>
          <p className="muted">
            <T id="email-templates.hint">{"Emails people send again and again. Fields like {{client_first_name}} fill in from the event when someone drafts an email."}</T>
          </p>
        </div>
        <Button variant="outline" onClick={() => setEditing({ start: null })}>
          <Plus size={14} aria-hidden /><T id="email-templates.new">New email template</T>
        </Button>
      </div>
      <ErrorText message={error} />
      {list.error ? <ErrorText message={list.error} /> : !list.data ? <LoadingSkeleton compact /> : groups.map(({ group, title }) => {
        const rows = list.data!.filter((one) => one.group === group && audiences.includes(one.audience));
        return (
          <div key={group} className="email-templates-group" role="group" aria-label={group === "mine" ? "My templates" : group === "company" ? "Company templates" : "Others' templates"}>
            <h3>{title}</h3>
            {rows.length ? (
              <ul>
                {rows.map((one) => (
                  <li key={one.id}>
                    <div>
                      <strong>{one.name}</strong>
                      <small className="muted">
                        {one.subject || <T id="email-templates.no-subject">No subject</T>}
                        {audienceNote(one)}
                        {" · "}
                        {one.shared
                          ? <T id="email-templates.shared">Shared</T>
                          : <T id="email-templates.personal" values={{ owner: one.ownerName ?? "its owner" }}>{"Personal ({owner})"}</T>}
                      </small>
                    </div>
                    <div className="email-templates-actions">
                      {group === "company" && (
                        <Button variant="ghost" aria-label={`Make my copy of ${one.name}`}
                          onClick={() => setEditing({ start: { name: one.name, audience: one.audience, subject: one.subject, body: one.body, shared: false } })}>
                          <T id="email-templates.make-copy">Make my copy</T>
                        </Button>
                      )}
                      {group === "others" && (
                        <Button variant="ghost" aria-label={`Make company template from ${one.name}`} disabled={busy === one.id} onClick={() => void promote(one)}>
                          <T id="email-templates.make-company">Make company template</T>
                        </Button>
                      )}
                      {one.canEdit && (
                        <Button variant="ghost" aria-label={`Edit ${one.name}`} onClick={() => setEditing({ template: one })}>
                          <T id="email-templates.edit">Edit</T>
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : group === "mine"
              ? <p className="muted"><T id="email-templates.mine.none">No templates of your own yet. Make one, or make your copy of a company template.</T></p>
              : <p className="muted"><T id="email-templates.none">No templates yet.</T></p>}
          </div>
        );
      })}
      {editing && (
        <EmailTemplateCard
          template={"template" in editing ? editing.template : null}
          start={"start" in editing ? editing.start : null}
          audiences={audiences}
          company={company}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); list.reload(); }}
        />
      )}
    </section>
  );
}

// "Insert field": the audience's fill-in fields, put in as {{key}}.
export function FieldPicker({ audience, label, onPick }: { audience: EmailAudience; label: string; onPick: (token: string) => void }) {
  const placeholder = useCopy("email-templates.insert-field", "Insert field");
  return (
    <Dropdown aria-label={label} value="" placeholder={placeholder}
      options={emailFieldsFor(audience).map((field: EmailField) => ({ value: field, label: emailFieldLabels[field] }))}
      onChange={(event) => { if (event.target.value) onPick(fieldToken(event.target.value as EmailField)); }} />
  );
}

// A new template (from scratch, or Make my copy's start), or an edit. Only an
// audience's managers may make or keep a company (shared) template; anyone
// else's is personal.
function EmailTemplateCard({ template, start, audiences, company, onClose, onSaved }: {
  template: EmailTemplate | null;
  start: Start | null;
  audiences: EmailAudience[];
  company: EmailAudience[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const from = template ?? start;
  const [name, setName] = useState(from?.name ?? "");
  const [audience, setAudience] = useState<EmailAudience>(from?.audience ?? audiences[0]);
  const [subject, setSubject] = useState(from?.subject ?? "");
  const [body, setBody] = useState<RichTextDoc>((from?.body as RichTextDoc | undefined) ?? emptyRichText);
  const [sharedChoice, setShared] = useState(from?.shared ?? company.includes(audience));
  const mayShare = company.includes(audience);
  const shared = mayShare && sharedChoice;
  const save = useSaveState();
  const subjectBox = useRef<HTMLInputElement>(null);
  // Where the field goes: the caret as it was after the last key or click in
  // the box while it had focus (a drag ends in a mouse up). Picking from the
  // menu moves focus off the box first, and the browser answers 0 for the
  // selection of a box that has lost focus or that a script filled in rather
  // than typed into, so no reading is taken on change, select or blur, only
  // on those two events and only while the box is the active element;
  // nothing remembered puts the field at the end.
  const caret = useRef<{ start: number; end: number } | null>(null);
  const rememberCaret = () => {
    const box = subjectBox.current;
    if (!box || document.activeElement !== box) return;
    const start = box.selectionStart ?? box.value.length;
    caret.current = { start, end: box.selectionEnd ?? start };
  };
  const insertInSubject = (token: string) => {
    const at = Math.min(caret.current?.start ?? subject.length, subject.length);
    const end = Math.min(Math.max(caret.current?.end ?? at, at), subject.length);
    setSubject(subject.slice(0, at) + token + subject.slice(end));
    caret.current = { start: at + token.length, end: at + token.length };
  };
  const submit = async () => {
    if (!name.trim()) return save.fail("Enter a name.");
    const input = { name: name.trim(), audience, subject, body, shared };
    const ok = await save.run(() => (template ? emailTemplatesApi.update(template.id, input) : emailTemplatesApi.create(input)), "Saved.");
    if (ok) onSaved();
  };
  const remove = async () => {
    if (!template) return;
    const sure = await confirmDialog({
      title: <T id="email-templates.delete.title">Delete this email template?</T>,
      body: <T id="email-templates.delete.body">No one can draft from it after this. Emails already drafted stay in each event's activity.</T>,
      confirmLabel: <T id="email-templates.delete.confirm">Delete</T>,
      tone: "danger",
    });
    if (!sure) return;
    if (await save.run(() => emailTemplatesApi.archive(template.id), "Deleted.")) onSaved();
  };
  return (
    <DetailDrawer open card="lg" failed={save.error} onClose={onClose}
      title={template ? <T id="email-templates.card.edit">Edit email template</T> : <T id="email-templates.card.new">New email template</T>}
      footer={<>
        {template && (
          <span className="form-actions__note">
            <Button variant="destructive-outline" type="button" disabled={save.busy} onClick={() => void remove()}><T id="email-templates.card.delete">Delete</T></Button>
          </span>
        )}
        <Button variant="outline" type="button" onClick={onClose}><T id="email-templates.card.cancel">Cancel</T></Button>
        <Button shortcut="save" type="button" disabled={save.busy} onClick={() => void submit()}><T id="email-templates.card.save">Save template</T></Button>
      </>}>
      <div className="email-template-form">
        <ErrorText message={save.error} />
        <label className="form-field">
          <span><T id="email-templates.card.name">Name</T></span>
          <input value={name} maxLength={120} autoFocus onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="form-field">
          <span><T id="email-templates.card.audience">For</T></span>
          <Dropdown aria-label="For" value={audience} disabled={audiences.length < 2}
            onChange={(event) => setAudience(event.target.value as EmailAudience)}
            options={audiences.map((one) => ({ value: one, label: emailAudienceLabels[one] }))} />
        </label>
        <div className="form-field">
          <span id="email-template-subject"><T id="email-templates.card.subject">Subject</T></span>
          <div className="email-template-subject">
            <input ref={subjectBox} aria-labelledby="email-template-subject" value={subject} maxLength={300}
              onChange={(event) => setSubject(event.target.value)}
              onKeyUp={rememberCaret} onMouseUp={rememberCaret} />
            <FieldPicker audience={audience} label="Insert field in subject" onPick={insertInSubject} />
          </div>
        </div>
        <div className="form-field">
          <span><T id="email-templates.card.body">Message</T></span>
          <RichTextEditor label="Message" value={body} onChange={setBody}
            tools={(insert) => <FieldPicker audience={audience} label="Insert field in message" onPick={insert} />} />
        </div>
        {mayShare && (
          <label className="email-template-shared">
            <RoundCheck checked={shared} aria-label="Shared with everyone" onChange={(event) => setShared(event.target.checked)} />
            <span><T id="email-templates.card.shared">Shared with everyone who drafts emails</T></span>
          </label>
        )}
        {!shared && <p className="muted"><T id="email-templates.card.personal-hint">Only you will see this template.</T></p>}
      </div>
    </DetailDrawer>
  );
}
