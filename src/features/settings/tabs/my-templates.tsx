import { Suspense, useState, type ReactNode } from "react";
import { ArrowLeft, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useNavigate } from "../../../app/use-navigate";
import type { TemplateSummary } from "../../../../shared/document-template";
import type { EmailTemplate } from "../../../../shared/email-templates";
import { myTemplateLink, myTemplatesLink } from "../../../../shared/settings-tabs";
import { T, useCopy } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { lazyPage } from "../../../app/page-transition";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { Button, CardPlaceholder, ErrorText, LoadingSkeleton, Section } from "../../../components/shared";
import { documentTemplatesApi } from "../../../services/document-templates";
import { emailTemplatesApi } from "../../../services/email-templates";
import { SaveMessages, useSaveState } from "./common";
import { EmailTemplateCard, EmailTemplateNote, emailTemplateAudiences, sureToDeleteEmailTemplate, type EmailTemplateEditing } from "./email-templates";
import { sureToDeleteTemplate, TemplateTags } from "./template-parts";
import "./my-templates.css";

// Settings › My Templates: a person's own proposal templates (anyone who writes
// proposals) and email templates (anyone who drafts emails), each with the
// company's under them to make a copy of. One proposal template opens in the
// builder in place of the two cards (?template=), and closing it comes back.
// The company's own are kept in Company settings › Company › Templates (templates.tsx).
// Every change marks the lists stale (src/services/core.ts), so the cards are up
// to date when the builder closes.
const TemplateBuilder = lazyPage(() => import("./templates").then((module) => ({ default: module.TemplateBuilder })));
const columns = { columns: [["my-proposal-templates"], ["my-email-templates"]] };
const NAME_MAX = 120;
const copyName = (name: string) => `Copy of ${name}`.slice(0, NAME_MAX);

export function MyTemplates() {
  const { can } = usePermissions();
  const [params] = useSearchParams();
  const proposals = can("proposals.write");
  const open = proposals ? params.get("template") : null;
  if (open) return <MyTemplate key={open} id={open} />;
  return (
    <PageGrid pageKey="settings.my-templates" columns={columns}>
      {proposals && <Block id="my-proposal-templates" name="My Proposal Templates" h={16}><MyProposalTemplates /></Block>}
      {emailTemplateAudiences(can).length > 0 && <Block id="my-email-templates" name="My Email Templates" h={16}><MyEmailTemplates /></Block>}
    </PageGrid>
  );
}

function MyTemplate({ id }: { id: string }) {
  const navigate = useNavigate();
  return <>
    <Button asChild variant="outline" className="my-template-back">
      <Link to={myTemplatesLink}><ArrowLeft size={14} aria-hidden /><T id="my-templates.back">Back to My Templates</T></Link>
    </Button>
    <PageGrid pageKey="settings.my-template">
      <Block id="my-template-builder" name="Template Builder" h={40}>
        <Suspense fallback={<CardPlaceholder variant="text" />}>
          <TemplateBuilder id={id} asksToLeave onChanged={() => {}} onRemoved={() => navigate(myTemplatesLink)} onPromoted={() => {}} />
        </Suspense>
      </Block>
    </PageGrid>
  </>;
}

// A template on one line: its name over a note, its state, then its buttons.
function TemplateRow({ name, note, state, children }: { name: string; note: ReactNode; state?: ReactNode; children: ReactNode }) {
  return (
    <li className="my-template">
      <span className="my-template__text"><strong>{name}</strong>{note && <small className="muted">{note}</small>}</span>
      {state}
      <span className="my-template__actions">{children}</span>
    </li>
  );
}

function MyProposalTemplates() {
  const { actor } = usePermissions();
  const navigate = useNavigate();
  const list = useResource(["document-templates"], documentTemplatesApi.list);
  const [adding, setAdding] = useState(false);
  const save = useSaveState();
  const mine = (list.data ?? []).filter((one) => one.owner && one.owner.id === actor?.userId);
  const company = (list.data ?? []).filter((one) => !one.owner && one.documentType === "proposal" && one.liveNumber);
  const open = (id: string) => navigate(myTemplateLink(id));
  const makeCopy = (one: TemplateSummary) => save.run(async () => open((await documentTemplatesApi.copy(one.id, { name: copyName(one.name) })).id), "");
  const duplicate = (one: TemplateSummary) => save.run(async () => {
    await documentTemplatesApi.copy(one.id, { name: copyName(one.name) });
    list.reload();
  }, "Duplicated.");
  const remove = async (one: TemplateSummary) => {
    if (await sureToDeleteTemplate() && await save.run(() => documentTemplatesApi.archive(one.id), "Deleted.")) list.reload();
  };
  return (
    <Section title={<T id="my-templates.proposals.title">My Proposal Templates</T>}
      action={!adding && <Button variant="outline" onClick={() => setAdding(true)}><Plus size={14} aria-hidden /><T id="my-templates.proposals.new">New Template</T></Button>}>
      <div className="my-templates">
        <p className="muted"><T id="my-templates.proposals.hint">Only you see and use these. Start from scratch or from a company template.</T></p>
        {adding && <NewProposalTemplate onClose={() => setAdding(false)} onCreated={open} />}
        <SaveMessages error={save.error} notice={save.notice} />
        {list.error ? <ErrorText message={list.error} /> : !list.data ? <LoadingSkeleton compact /> : <>
          {mine.length ? (
            <ul aria-label="My Proposal Templates">
              {mine.map((one) => (
                <TemplateRow key={one.id} name={one.name} state={<TemplateTags template={one} />}
                  note={one.styleFrom && <T id="my-templates.proposals.style-from" values={{ name: one.styleFrom.name }}>{"Style follows {name}"}</T>}>
                  <Button asChild variant="ghost" size="icon"><Link to={myTemplateLink(one.id)} aria-label={`Edit ${one.name}`}><Pencil size={14} aria-hidden /></Link></Button>
                  <Button variant="ghost" size="icon" aria-label={`Duplicate ${one.name}`} disabled={save.busy} onClick={() => void duplicate(one)}><Copy size={14} aria-hidden /></Button>
                  <Button variant="destructive-ghost" size="icon" aria-label={`Delete ${one.name}`} disabled={save.busy} onClick={() => void remove(one)}><Trash2 size={14} aria-hidden /></Button>
                </TemplateRow>
              ))}
            </ul>
          ) : <p className="muted"><T id="my-templates.proposals.none">No proposal templates of your own yet.</T></p>}
          {company.length > 0 && <>
            <h3><T id="my-templates.company">Company Templates</T></h3>
            <ul aria-label="Company Proposal Templates">
              {company.map((one) => (
                <TemplateRow key={one.id} name={one.name} note={one.isDefault && <T id="my-templates.proposals.default">The company's default</T>}>
                  <Button variant="outline" aria-label={`Make My Copy of ${one.name}`} disabled={save.busy} onClick={() => void makeCopy(one)}>
                    <Copy size={14} aria-hidden /><T id="my-templates.make-copy">Make My Copy</T>
                  </Button>
                </TemplateRow>
              ))}
            </ul>
          </>}
        </>}
      </div>
    </Section>
  );
}

function NewProposalTemplate({ onCreated, onClose }: { onCreated: (id: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const save = useSaveState();
  const placeholder = useCopy("my-templates.proposals.name.placeholder", "Name of your template");
  return (
    <form className="template-new" onSubmit={(event) => {
      event.preventDefault();
      void save.run(async () => onCreated((await documentTemplatesApi.createMine({ name: name.trim() })).id), "");
    }}>
      <input aria-label="Name of Your Template" placeholder={placeholder} data-copy-id="my-templates.proposals.name.placeholder" autoFocus
        value={name} maxLength={NAME_MAX} onChange={(event) => setName(event.target.value)} />
      <Button type="submit" disabled={save.busy || !name.trim()}><T id="my-templates.proposals.create">Create</T></Button>
      <Button type="button" variant="ghost" shortcut="cancel-editing" data-drops="" onClick={onClose}><T id="my-templates.proposals.cancel">Cancel</T></Button>
      <ErrorText message={save.error} />
    </form>
  );
}

function MyEmailTemplates() {
  const { can } = usePermissions();
  const audiences = emailTemplateAudiences(can);
  const list = useResource(["email-templates"], () => emailTemplatesApi.list());
  const [editing, setEditing] = useState<EmailTemplateEditing | null>(null);
  const save = useSaveState();
  const shown = (group: EmailTemplate["group"]) => (list.data ?? []).filter((one) => one.group === group && audiences.includes(one.audience));
  const [mine, company] = [shown("mine"), shown("company")];
  const startOf = ({ name, audience, subject, body }: EmailTemplate) => ({ name, audience, subject, body });
  const duplicate = (one: EmailTemplate) => save.run(async () => {
    await emailTemplatesApi.create({ ...startOf(one), name: copyName(one.name), shared: false });
    list.reload();
  }, "Duplicated.");
  const remove = async (one: EmailTemplate) => {
    if (await sureToDeleteEmailTemplate() && await save.run(() => emailTemplatesApi.archive(one.id), "Deleted.")) list.reload();
  };
  return (
    <Section title={<T id="my-templates.emails.title">My Email Templates</T>}
      action={<Button variant="outline" onClick={() => setEditing({ start: null })}><Plus size={14} aria-hidden /><T id="my-templates.emails.new">New Email Template</T></Button>}>
      <div className="my-templates">
        <p className="muted"><T id="my-templates.emails.hint">{"Emails you send again and again. Fields like {{client_first_name}} fill in from the event."}</T></p>
        <SaveMessages error={save.error} notice={save.notice} />
        {list.error ? <ErrorText message={list.error} /> : !list.data ? <LoadingSkeleton compact /> : <>
          {mine.length ? (
            <ul aria-label="My Email Templates">
              {mine.map((one) => (
                <TemplateRow key={one.id} name={one.name} note={<EmailTemplateNote template={one} audiences={audiences} />}>
                  <Button variant="ghost" size="icon" aria-label={`Edit ${one.name}`} onClick={() => setEditing({ template: one })}><Pencil size={14} aria-hidden /></Button>
                  <Button variant="ghost" size="icon" aria-label={`Duplicate ${one.name}`} disabled={save.busy} onClick={() => void duplicate(one)}><Copy size={14} aria-hidden /></Button>
                  <Button variant="destructive-ghost" size="icon" aria-label={`Delete ${one.name}`} disabled={save.busy} onClick={() => void remove(one)}><Trash2 size={14} aria-hidden /></Button>
                </TemplateRow>
              ))}
            </ul>
          ) : <p className="muted"><T id="my-templates.emails.none">No email templates of your own yet.</T></p>}
          {company.length > 0 && <>
            <h3><T id="my-templates.company">Company Templates</T></h3>
            <ul aria-label="Company Email Templates">
              {company.map((one) => (
                <TemplateRow key={one.id} name={one.name} note={<EmailTemplateNote template={one} audiences={audiences} />}>
                  <Button variant="outline" aria-label={`Make My Copy of ${one.name}`} onClick={() => setEditing({ start: startOf(one) })}>
                    <Copy size={14} aria-hidden /><T id="my-templates.make-copy">Make My Copy</T>
                  </Button>
                </TemplateRow>
              ))}
            </ul>
          </>}
        </>}
      </div>
      {editing && (
        <EmailTemplateCard editing={editing} audiences={audiences}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); list.reload(); }} />
      )}
    </Section>
  );
}
