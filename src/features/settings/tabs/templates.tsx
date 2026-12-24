import { buildInvoiceModel } from "../../../../shared/invoice-model";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Copy, Eye, FileText, GripVertical, Plus, Star, Trash2, Upload } from "lucide-react";
import {
  adjustmentTypes,
  blockKindLabelFor,
  blockKinds,
  blockTitle,
  documentTypeLabels,
  documentTypes,
  eventPartLabels,
  fieldLabels,
  fieldsBlockFields,
  menuLayoutLabels,
  menuLayouts,
  newBlock,
  pricedSectionLabels,
  pricedSectionLabelsFor,
  pricedSections,
  templateContentSchema,
  templateFonts,
  type Adjustment,
  type BlockKind,
  type DocumentTemplate,
  type DocumentType,
  type TemplateBlock,
  type TemplateContent,
  type TemplateStyle,
  type TemplateSummary,
} from "../../../../shared/document-template";
import { formatBusinessDateTime } from "../../../../shared/time";
import { T, useCopy } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import type { CodeColumns } from "../../../app/live-edit/layout-state";
import { useDebounced } from "../../../app/paging";
import { useResource } from "../../../app/useResource";
import { usePermissions } from "../../../app/permissions";
import { Link } from "react-router-dom";
import { Button, EmptyState, ErrorText, LoadingSkeleton, Tabs, confirmDialog } from "../../../components/shared";
import { Dropdown } from "../../../components/ui/Dropdown";
import { RoundCheck } from "../../../components/ui/round-check";
import { uploadAttachment } from "../../../services/attachments";
import { documentTemplatesApi } from "../../../services/document-templates";
import { DocumentPreview } from "../../documents/render/document-preview";
import { buildProposalModel } from "../../../../shared/proposal-model";
import { SAMPLE_EVENT_VALUES, SAMPLE_SALESPERSON, sampleDocument, sampleInvoice } from "../../documents/render/sample";
import { loadPictures } from "../../documents/render/structured-files";
import type { DocImage } from "../../../../shared/doc-model";
import { RichField } from "../../sales/structured-editor/rich-field";
import { RichView } from "../../sales/structured-editor/rich-view";
import { useWiderThan } from "../../sales/structured-editor/editor-chrome";
import { AutomatedEmailsPage } from "./automated-emails";
import { SaveMessages, useSaveState } from "./common";
import { EmailTemplatesSection } from "./email-templates";
import { SubTabs } from "./sub-tabs";
import "../../sales/structured-editor/structured-editor.css";
import "./templates.css";

// Company settings › Templates, in sub-tabs: Templates and, for the people who
// keep the company's email templates (email_templates.manage), Automated
// emails (automated-emails.tsx). Someone with only the first sees no tab row.
//
// Templates (Admin). The templates (left), the selected
// template's blocks in order (center) and the selected block's settings
// (right). The list is a column beside the builder on a wide page and
// a dropdown above it on a narrow one; the builder has Blocks and Style tabs and
// the sample preview beside it when there is room. Anyone else who writes proposals gets My proposal templates: their
// own copies of company proposal templates in the same builder, without the
// style settings (a copy's style follows its company template). Edits make a draft; Publish makes it the live version. Each document
// type has one default. Preview with a sample event renders the draft as the
// client will receive it.

const newId = (kind: string) => `${kind}-${crypto.randomUUID().slice(0, 8)}`;
const move = <Item,>(list: Item[], index: number, to: number) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item);
  return next;
};


// The Blocks list names each block in sentence case ("Setup /
// decor"); the printed heading keeps the template's own capitals. A
// BEO's or an invoice's priced block is named for the part of the event it
// shows (Menu, Drinks, Staff, Setup / decor).
const listName = (block: TemplateBlock, documentType: DocumentType) => {
  if (block.kind === "priced" && documentType !== "proposal") return eventPartLabels[block.section];
  const title = blockTitle(block);
  return title === title.toUpperCase() ? title.charAt(0) + title.slice(1).toLowerCase() : title;
};
// On a wide page (1280-wide screens and up) the list is a column
// about a quarter wide beside the selected template's builder; narrower, the
// list is one dropdown above the builder, so the builder starts on the first
// screen. Measured on the page's content in layout px, so the page keeps its
// columns while an Admin edits it (drawn scaled beside the editor), and on the
// screen, since a window under 1280 folds the sidebar and leaves the page as
// much room as a 1280-wide one.
const TWO_COLUMNS_MIN = 960;
const TWO_COLUMNS_SCREEN = "(min-width: 1280px)";
const screenQuery = () => (typeof window !== "undefined" && typeof window.matchMedia === "function"
  ? window.matchMedia(TWO_COLUMNS_SCREEN) : null);
const watchScreen = (change: () => void) => {
  const list = screenQuery();
  list?.addEventListener("change", change);
  return () => list?.removeEventListener("change", change);
};
// No matchMedia (old test DOMs): the page's measured room alone decides.
const wideScreen = () => screenQuery()?.matches ?? true;
const twoColumns: CodeColumns = {
  columns: [["templates", "my-proposal-templates"], ["builder", "my-template-builder"]],
  weights: [2, 5],
  below: ["email-templates"],
};
// The list's order, which is also the order the page picks from: by type as
// the headings go (Proposal, BEO, Invoice), each type's default first.
const inListOrder = (rows: TemplateSummary[]) =>
  documentTypes.flatMap((type) => rows.filter((one) => one.documentType === type).sort((a, b) => Number(b.isDefault) - Number(a.isDefault)));

export function TemplatesTab() {
  const { can } = usePermissions();
  return <SubTabs copyKey="settings.templates" tabs={[
    { tab: "templates", name: "Templates", page: <TemplatesPage /> },
    ...(can("email_templates.manage") ? [{ tab: "automated-emails", name: "Automated emails", page: <AutomatedEmailsPage /> }] : []),
  ]} />;
}

function TemplatesPage() {
  const { can } = usePermissions();
  // The Admin keeps the company's document templates; anyone else who writes
  // proposals sees My proposal templates; everyone here, the email templates.
  const documents = can("settings.manage");
  const personal = !documents && can("proposals.write");
  const list = useResource(["document-templates"], documents || personal ? documentTemplatesApi.list : async () => []);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const roomy = useWiderThan(frame, TWO_COLUMNS_MIN);
  const screenWide = useSyncExternalStore(watchScreen, wideScreen, () => true);
  const wide = roomy && screenWide;
  const personalHeading = useCopy("templates.list.personal", "Personal proposal templates");
  const company = inListOrder((list.data ?? []).filter((one) => !one.owner));
  const owned = inListOrder((list.data ?? []).filter((one) => one.owner));
  const copyable = company.filter((one) => one.documentType === "proposal" && one.liveNumber);
  // The page opens on the first template listed (the default proposal).
  const current = selected ?? (documents ? company[0]?.id : owned[0]?.id) ?? null;
  const picked = (id: string | null) => { list.reload(); setSelected(id); };
  const builder = current
    ? <TemplateBuilder key={current} id={current} onChanged={() => list.reload()} onRemoved={() => picked(null)} onPromoted={picked} />
    : null;
  const groups: TemplateGroup[] = documents
    ? [
      ...documentTypes.map((type) => ({ key: type, heading: documentTypeLabels[type], rows: company.filter((one) => one.documentType === type) })),
      // Everyone's personal proposal templates, owner shown.
      ...(owned.length ? [{ key: "personal", heading: personalHeading, rows: owned, showOwner: true }] : []),
    ]
    : [{ key: "mine", heading: "", rows: owned }];
  const pick = list.error ? <ErrorText message={list.error} /> : !list.data ? <LoadingSkeleton compact /> : wide
    ? <TemplateLists groups={groups} current={current} onPick={setSelected} />
    : <TemplatePicker groups={groups} current={current} onPick={setSelected} />;
  const opener = (label: ReactNode, icon: ReactNode) => !adding && (
    <Button variant="outline" className="template-list-add" onClick={() => setAdding(true)}>{icon}{label}</Button>
  );
  return (
    <div ref={setFrame} className="templates-page">
      <PageGrid pageKey="settings.templates" columns={wide ? twoColumns : undefined}>
        {documents && <Block id="templates" name="Templates" h={14}>
          <section className="template-list" aria-label="Templates">
            <div className="template-list-head">
              <h2><T id="templates.list.title">Templates</T></h2>
              {opener(<T id="templates.new.open">New template</T>, <Plus size={14} aria-hidden />)}
            </div>
            {adding && <NewTemplate templates={company} onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); picked(id); }} />}
            {pick}
            {/* Uploaded template files live in Documents › Templates. */}
            {can("attachments.read") && <Link className="template-list-files" to="/documents/templates"><T id="templates.list.files-link">Uploaded template files</T></Link>}
          </section>
        </Block>}
        {documents && <Block id="builder" name="Template builder" h={40}>
          {builder ?? <EmptyState icon={FileText} title={<T id="templates.builder.none">Pick a template</T>} />}
        </Block>}
        {personal && <Block id="my-proposal-templates" name="My proposal templates" h={10}>
          <section className="template-list" aria-label="My proposal templates">
            <div className="template-list-head">
              <h2><T id="templates.mine.title">My proposal templates</T></h2>
              {copyable.length > 0 && opener(<T id="templates.copy.open">Make my copy</T>, <Copy size={14} aria-hidden />)}
            </div>
            <p className="muted template-list-hint"><T id="templates.mine.hint">Your own wording for proposals, in the company's style. New from template offers them under My templates.</T></p>
            {adding && <MakeMyCopy templates={copyable} onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); picked(id); }} />}
            {list.data && !list.error && !owned.length
              ? <p className="muted"><T id="templates.mine.none">No proposal templates of your own yet. Make your copy of a company template to start one.</T></p>
              : pick}
          </section>
        </Block>}
        {personal && builder && <Block id="my-template-builder" name="My template builder" h={40}>
          {builder}
        </Block>}
        <Block id="email-templates" name="Email templates" h={18}>
          <EmailTemplatesSection />
        </Block>
      </PageGrid>
    </div>
  );
}

type TemplateGroup = { key: string; heading: string; rows: TemplateSummary[]; showOwner?: boolean };

// One template's state, on its row: Default (with the star) and Live vN, or
// Draft while it has never been published.
function TemplateTags({ template }: { template: TemplateSummary }) {
  return (
    <span className="template-list-tags">
      {template.isDefault && <span className="template-list-default"><Star size={12} aria-hidden /><T id="templates.list.default">Default</T></span>}
      {template.liveNumber
        ? <span className="pill pill--neutral"><T id="templates.list.live" values={{ number: template.liveNumber }}>{"Live v{number}"}</T></span>
        : <span className="pill pill--warning"><T id="templates.list.unpublished">Draft</T></span>}
    </span>
  );
}

// The wide page's list: compact one-line rows under the type headings.
function TemplateLists({ groups, current, onPick }: { groups: TemplateGroup[]; current: string | null; onPick: (id: string) => void }) {
  return (
    <>
      {groups.map((group) => (
        <div key={group.key} className="template-list-group">
          {group.heading && <h3>{group.heading}</h3>}
          <ul>
            {group.rows.map((one) => (
              <li key={one.id}>
                <button type="button" className={`template-list-item${one.id === current ? " is-selected" : ""}`} aria-current={one.id === current || undefined}
                  title={group.showOwner && one.owner ? `${one.name} · ${one.owner.name}` : one.name} onClick={() => onPick(one.id)}>
                  <span className="template-list-name">
                    {one.name}
                    {group.showOwner && one.owner && <small className="muted"> · {one.owner.name}</small>}
                  </span>
                  <TemplateTags template={one} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

// The narrow page's list: one dropdown, grouped by type.
function TemplatePicker({ groups, current, onPick }: { groups: TemplateGroup[]; current: string | null; onPick: (id: string) => void }) {
  return (
    <Dropdown aria-label="Template" className="template-picker" value={current ?? ""} onValueChange={(value) => { if (value) onPick(value); }}
      options={groups.flatMap((group) => group.rows.map((one) => ({
        value: one.id,
        text: one.name,
        ...(group.heading && { group: group.heading }),
        label: (
          <span className="template-picker-option">
            <span className="template-list-name">{one.name}{group.showOwner && one.owner && <small className="muted"> · {one.owner.name}</small>}</span>
            <TemplateTags template={one} />
          </span>
        ),
      })))} />
  );
}

// Make my copy: a personal proposal template from a published company one.
function MakeMyCopy({ templates, onCreated, onClose }: { templates: TemplateSummary[]; onCreated: (id: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const save = useSaveState();
  const namePlaceholder = useCopy("templates.copy.name.placeholder", "Name of your template");
  const source = from || templates[0]?.id || "";
  return (
    <form className="template-new" onSubmit={(event) => {
      event.preventDefault();
      void save.run(async () => {
        const made = await documentTemplatesApi.copy(source, { name });
        setName("");
        onCreated(made.id);
      }, "Your copy is ready.");
    }}>
      <Dropdown aria-label="Copy of" value={source} onChange={(event) => setFrom(event.target.value)}
        options={templates.map((one) => ({ value: one.id, label: one.name, text: one.name }))} />
      <input aria-label="Name of your template" placeholder={namePlaceholder} data-copy-id="templates.copy.name.placeholder" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
      <Button type="submit" disabled={save.busy || !name.trim() || !source}><T id="templates.copy.create">Make my copy</T></Button>
      <Button type="button" variant="ghost" onClick={onClose}><T id="templates.copy.cancel">Cancel</T></Button>
      <SaveMessages error={save.error} notice={save.notice} />
    </form>
  );
}

function NewTemplate({ onCreated, onClose, templates }: { onCreated: (id: string) => void; onClose: () => void; templates: { id: string; name: string; documentType: DocumentType }[] }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<DocumentType>("proposal");
  const [copyFrom, setCopyFrom] = useState("");
  const save = useSaveState();
  const namePlaceholder = useCopy("templates.new.name.placeholder", "Template name");
  return (
    <form className="template-new" onSubmit={(event) => {
      event.preventDefault();
      void save.run(async () => {
        const made = await documentTemplatesApi.create({ name, documentType: type, ...(copyFrom && { copyFrom }) });
        setName("");
        onCreated(made.id);
      }, "Template created.");
    }}>
      <input aria-label="Template name" placeholder={namePlaceholder} data-copy-id="templates.new.name.placeholder" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
      <Dropdown aria-label="Document type" value={type} onChange={(event) => { setType(event.target.value as DocumentType); setCopyFrom(""); }}>
        {documentTypes.map((one) => <option key={one} value={one}>{documentTypeLabels[one]}</option>)}
      </Dropdown>
      <Dropdown aria-label="Start from" value={copyFrom} onChange={(event) => setCopyFrom(event.target.value)}>
        <option value="">The base default</option>
        {templates.filter((one) => one.documentType === type).map((one) => <option key={one.id} value={one.id}>{`A copy of ${one.name}`}</option>)}
      </Dropdown>
      <Button type="submit" disabled={save.busy || !name.trim()}><T id="templates.new.create">Create</T></Button>
      <Button type="button" variant="ghost" onClick={onClose}><T id="templates.new.cancel">Cancel</T></Button>
      <SaveMessages error={save.error} notice={save.notice} />
    </form>
  );
}

const builderTabs = ["Blocks", "Style"] as const;
type BuilderTab = (typeof builderTabs)[number];
// The builder's width from which the preview fits beside it (the page 1440
// wide and up, with the list beside the builder).
const SIDE_PREVIEW_MIN = 740;
const PREVIEW_DELAY_MS = 300;

export function TemplateBuilder({ id, onChanged, onRemoved, onPromoted }: { id: string; onChanged: () => void; onRemoved: () => void; onPromoted: (id: string) => void }) {
  const { can } = usePermissions();
  const loaded = useResource(["document-template", id], () => documentTemplatesApi.get(id));
  const [template, setTemplate] = useState<DocumentTemplate | null>(null);
  const [name, setName] = useState("");
  const [content, setContent] = useState<TemplateContent | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState(false);
  const [pictureUrls, setPictureUrls] = useState<Record<string, string>>({});
  const save = useSaveState();
  const dragFrom = useRef<number | null>(null);
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  // Blocks and Style are tabs; the sample preview sits beside the
  // builder when there is room (the Preview switch, on by default), else it
  // opens over the builder (`preview`) with Back to builder.
  const [tab, setTab] = useState<BuilderTab>("Blocks");
  const [panel, setPanel] = useState(true);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const roomy = useWiderThan(root, SIDE_PREVIEW_MIN);
  // The panel follows the draft within a second of a change.
  const settled = useDebounced(content, PREVIEW_DELAY_MS);

  const accept = (value: DocumentTemplate) => {
    setTemplate(value);
    setName(value.name);
    setContent(value.draft);
    setPictureUrls(value.pictures);
    setDirty(false);
  };
  if (loaded.data && !template) accept(loaded.data);

  const problems = useMemo(() => {
    if (!content) return [];
    const parsed = templateContentSchema.safeParse(content);
    return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
  }, [content]);

  if (loaded.error) return <ErrorText message={loaded.error} />;
  if (!template || !content) return <LoadingSkeleton />;

  const blocks = content.blocks;
  const block = blocks.find((one) => one.id === selectedBlock) ?? null;
  // Someone else's personal template (the Admin reading it) can't change here.
  const mine = template.canEdit;
  const edit = (next: TemplateContent) => {
    if (!mine) return;
    setContent(next);
    setDirty(true);
  };
  const setBlocks = (next: TemplateBlock[]) => edit({ ...content, blocks: next });
  const updateBlock = (changed: TemplateBlock) => setBlocks(blocks.map((one) => (one.id === changed.id ? changed : one)));
  const reorder = (index: number, to: number) => {
    if (to < 0 || to >= blocks.length) return;
    setBlocks(move(blocks, index, to));
    // Keep the moved block focused, so the keys can keep moving it.
    requestAnimationFrame(() => rows.current[to]?.focus());
  };
  const onRowKey = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (event.target !== event.currentTarget) return;
    if (event.altKey && event.key === "ArrowUp") { event.preventDefault(); reorder(index, index - 1); }
    else if (event.altKey && event.key === "ArrowDown") { event.preventDefault(); reorder(index, index + 1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); rows.current[index - 1]?.focus(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); rows.current[index + 1]?.focus(); }
    else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedBlock(blocks[index].id); }
  };

  // A proposal template saved before the menu layout choice is
  // saved with the layout its Style shows (Grouped by course).
  const saved = (): TemplateContent => (template.documentType === "proposal" && !content.style.menuLayout
    ? { ...content, style: { ...content.style, menuLayout: "grouped" } } : content);
  const saveDraft = () => save.run(async () => {
    accept(await documentTemplatesApi.save(id, { name, content: saved(), updatedAt: template.updatedAt }));
    onChanged();
  }, "Draft saved.");
  const publish = () => save.run(async () => {
    if (dirty) accept(await documentTemplatesApi.save(id, { name, content: saved(), updatedAt: template.updatedAt }));
    accept(await documentTemplatesApi.publish(id));
    onChanged();
  }, "Published.");
  const makeDefault = () => save.run(async () => {
    accept(await documentTemplatesApi.makeDefault(id));
    onChanged();
  }, "This is now the default template.");
  // A personal template: its owner deletes it; the Admin may make it a company one.
  const remove = async () => {
    const sure = await confirmDialog({
      title: <T id="templates.builder.delete.title">Delete this template?</T>,
      body: <T id="templates.builder.delete.body">New from template won't offer it after this. Proposal versions already made from it don't change.</T>,
      confirmLabel: <T id="templates.builder.delete.confirm">Delete</T>,
      tone: "danger",
    });
    if (sure && await save.run(() => documentTemplatesApi.archive(id), "Deleted.")) onRemoved();
  };
  const promote = () => save.run(async () => {
    const made = await documentTemplatesApi.promote(id);
    onPromoted(made.id);
  }, "Made a company template.");

  const showPanel = roomy && panel;
  const kindLabel = (kind: BlockKind) => blockKindLabelFor(kind, template.documentType);
  const nameOf = (one: TemplateBlock) => listName(one, template.documentType);

  return (
    <div ref={setRoot} className="template-builder">
      {preview && !roomy ? (
        <div className="structured-preview">
          <div className="structured-preview-bar">
            <Button variant="outline" onClick={() => setPreview(false)}><ArrowLeft size={14} aria-hidden /><T id="templates.preview.back">Back to builder</T></Button>
            <span className="muted"><T id="templates.preview.note">The draft with an invented sample event.</T></span>
          </div>
          <SamplePreview template={template} content={content} pictureUrls={pictureUrls} />
        </div>
      ) : <>
        <div className="template-builder-head">
          <div className="template-builder-title">
            <input aria-label="Template name" className="template-name" value={name} maxLength={120} readOnly={!mine} onChange={(event) => { setName(event.target.value); setDirty(true); }} />
            <span className="muted template-builder-state">
              {template.owner && !mine && <><T id="templates.builder.owner" values={{ owner: template.owner.name }}>{"{owner}'s template"}</T> · </>}
              {documentTypeLabels[template.documentType]}
              {template.isDefault && <> · <T id="templates.builder.is-default">Default</T></>}
              {" · "}
              {template.liveVersion ? <T id="templates.builder.live" values={{ number: template.liveVersion.number }}>{"Live version {number}"}</T> : <T id="templates.builder.not-live">Not published yet</T>}
              {(dirty || template.unpublished) && <> · <T id="templates.builder.draft">Draft not published</T></>}
            </span>
          </div>
          <div className="template-builder-actions">
            {mine && <>
              <Button shortcut="save" variant="outline" disabled={save.busy || !dirty || problems.length > 0} onClick={() => void saveDraft()}><T id="templates.builder.save">Save draft</T></Button>
              <Button disabled={save.busy || problems.length > 0 || (!dirty && !template.unpublished)} onClick={() => void publish()}><T id="templates.builder.publish">Publish</T></Button>
            </>}
            {!template.owner && <Button variant="outline" disabled={save.busy || template.isDefault || !template.liveVersion} onClick={() => void makeDefault()}><Star size={14} aria-hidden /><T id="templates.builder.make-default">Make default</T></Button>}
            {template.owner && can("settings.manage") && <Button variant="outline" disabled={save.busy} onClick={() => void promote()}><T id="templates.builder.make-company">Make company template</T></Button>}
            {template.owner && mine && <Button variant="destructive-outline" disabled={save.busy} onClick={() => void remove()}><Trash2 size={14} aria-hidden /><T id="templates.builder.delete">Delete</T></Button>}
          </div>
        </div>
        <SaveMessages error={save.error} notice={save.notice} />
        {problems.length > 0 && <ul role="alert" className="error-message">{[...new Set(problems)].map((problem) => <li key={problem}>{problem}</li>)}</ul>}
        {/* The Blocks and Style panels are inside the page's sub-tab panel,
            which has the id these tabs name (sub-panel). */}
        <div className="template-builder-bar">
          <Tabs sub label="Template builder" copyKey="templates.builder" tabs={[...builderTabs]} value={tab} onChange={(next) => setTab(next as BuilderTab)} />
          {roomy
            ? <label className="template-check template-preview-switch"><RoundCheck role="switch" aria-label="Preview" checked={panel} onChange={(event) => setPanel(event.target.checked)} /> <T id="templates.builder.preview-switch">Preview</T></label>
            : <Button variant="outline" disabled={problems.length > 0} onClick={() => setPreview(true)}><Eye size={14} aria-hidden /><T id="templates.builder.preview">Preview</T></Button>}
        </div>
        <div className={`template-builder-body${showPanel ? " has-preview" : ""}`}>
          <div className="template-builder-main">
            <div className="template-builder-columns" role="tabpanel" aria-labelledby="subtab-Blocks" hidden={tab !== "Blocks"}>
              <section className="template-blocks" aria-label="Blocks">
                <h3><T id="templates.blocks.title">Blocks</T></h3>
                {mine && <p className="muted"><T id="templates.blocks.hint">Drag a block, or focus it and press Alt+Up or Alt+Down, to move it.</T></p>}
                <ol>
                  {blocks.map((one, index) => (
                    <li key={one.id} ref={(element) => { rows.current[index] = element; }} tabIndex={0} draggable={mine}
                      className={`template-block-row structured-kind-${one.kind}${one.id === selectedBlock ? " is-selected" : ""}`}
                      aria-label={`${nameOf(one)}, ${kindLabel(one.kind)}, block ${index + 1} of ${blocks.length}`}
                      aria-current={one.id === selectedBlock || undefined}
                      onClick={() => setSelectedBlock(one.id)} onKeyDown={(event) => onRowKey(event, index)}
                      onDragStart={() => { dragFrom.current = index; }}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => { event.preventDefault(); if (dragFrom.current !== null && dragFrom.current !== index) reorder(dragFrom.current, index); dragFrom.current = null; }}>
                      <GripVertical size={14} aria-hidden className="muted" />
                      <span className="template-block-text">
                        <span className="template-block-name">{nameOf(one)}</span>
                        <small className="muted template-block-kind">{kindLabel(one.kind)}</small>
                      </span>
                      {mine && <span className="template-block-tools">
                        <Button variant="ghost" size="icon" aria-label={`Move ${nameOf(one)} up`} disabled={index === 0} onClick={(event) => { event.stopPropagation(); reorder(index, index - 1); }}><ArrowUp size={14} aria-hidden /></Button>
                        <Button variant="ghost" size="icon" aria-label={`Move ${nameOf(one)} down`} disabled={index === blocks.length - 1} onClick={(event) => { event.stopPropagation(); reorder(index, index + 1); }}><ArrowDown size={14} aria-hidden /></Button>
                        <Button variant="ghost" size="icon" aria-label={`Duplicate ${nameOf(one)}`} disabled={one.kind === "custom"}
                          onClick={(event) => { event.stopPropagation(); setBlocks([...blocks.slice(0, index + 1), { ...structuredClone(one), id: newId(one.kind) }, ...blocks.slice(index + 1)]); }}><Copy size={14} aria-hidden /></Button>
                        <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${nameOf(one)}`} disabled={blocks.length === 1}
                          onClick={(event) => { event.stopPropagation(); setBlocks(blocks.filter((_, at) => at !== index)); if (selectedBlock === one.id) setSelectedBlock(null); }}><Trash2 size={14} aria-hidden /></Button>
                      </span>}
                    </li>
                  ))}
                </ol>
                {mine && <Dropdown aria-label="Add block" value="" onChange={(event) => {
                  const kind = event.target.value as BlockKind;
                  if (!kind) return;
                  const made = newBlock(kind, newId(kind));
                  setBlocks([...blocks, made]);
                  setSelectedBlock(made.id);
                }}>
                  <option value="">Add block…</option>
                  {blockKinds.filter((kind) => kind !== "custom" || !blocks.some((one) => one.kind === "custom")).map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
                </Dropdown>}
              </section>
              <section className="template-settings" aria-label="Block settings">
                {block ? <fieldset className="template-settings-fields" disabled={!mine}><BlockSettings block={block} documentType={template.documentType} onChange={updateBlock} /></fieldset> : <p className="muted"><T id="templates.settings.pick">Pick a block to see its settings.</T></p>}
                <Versions template={template} />
              </section>
            </div>
            <div className="template-builder-style" role="tabpanel" aria-labelledby="subtab-Style" hidden={tab !== "Style"}>
              {/* A personal copy's style follows its company template. */}
              {template.styleFrom
                ? <p className="muted template-style-follows"><T id="templates.style.follows" values={{ name: template.styleFrom.name }}>{"Style follows {name}"}</T></p>
                : <StyleSettings templateId={id} documentType={template.documentType} style={content.style} pictureUrls={pictureUrls}
                  onPicture={(attachmentId, url) => setPictureUrls((urls) => ({ ...urls, [attachmentId]: url }))}
                  onChange={(style) => edit({ ...content, style })} />}
            </div>
          </div>
          {showPanel && (
            <aside className="template-preview-panel" aria-label="Preview">
              <SamplePreview template={template} content={settled ?? content} pictureUrls={pictureUrls} />
            </aside>
          )}
        </div>
      </>}
    </div>
  );
}

function Labelled({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <label className="template-setting"><span>{label}</span>{children}</label>;
}

function BlockSettings({ block, documentType, onChange }: { block: TemplateBlock; documentType: DocumentType; onChange: (block: TemplateBlock) => void }) {
  const heading = (value: string) => (
    <Labelled label={<T id="templates.settings.heading">Heading</T>}>
      <input aria-label="Heading" value={value} maxLength={120} onChange={(event) => onChange({ ...block, heading: event.target.value } as TemplateBlock)} />
    </Labelled>
  );
  const nameInput = (value: string) => (
    <Labelled label={<T id="templates.settings.name">Name</T>}>
      <input aria-label="Block name" value={value} maxLength={120} onChange={(event) => onChange({ ...block, name: event.target.value } as TemplateBlock)} />
    </Labelled>
  );
  return (
    <div className="template-block-settings">
      <h3>{blockKindLabelFor(block.kind, documentType)}</h3>
      {block.kind === "locked" && (
        <>
          {nameInput(block.name)}
          {/* a BEO's header prints on page 1 only, so BEO templates
              say so instead of offering the every-page header. */}
          {documentType === "beo"
            ? <p className="muted template-header-note"><T id="templates.settings.beo-header-note">On BEOs the header prints on the first page only</T></p>
            : <label className="template-check"><RoundCheck checked={block.repeat} onChange={(event) => onChange({ ...block, repeat: event.target.checked })} /> <T id="templates.settings.repeat">Print at the top of every page (page header)</T></label>}
          {/* The contract ends with the client's and the company's signature and date lines. */}
          {documentType === "proposal" && !block.repeat && (
            <label className="template-check"><RoundCheck checked={Boolean(block.signatureLines)} onChange={(event) => onChange({ ...block, signatureLines: event.target.checked })} /> <T id="templates.settings.signature-lines">Signature lines</T></label>
          )}
          <RichField key={block.id} label={`Text of ${block.name || "locked text"}`} value={block.content} tokens onChange={(content) => onChange({ ...block, content })} />
          <details>
            <summary><T id="templates.settings.as-printed">How it reads</T></summary>
            <RichView doc={block.content} tokens="chips" />
          </details>
        </>
      )}
      {block.kind === "fields" && (
        <>
          {nameInput(block.name)}
          <fieldset className="template-checks">
            <legend><T id="templates.settings.fields">Fields, in this order</T></legend>
            {fieldsBlockFields.map((key) => (
              <label key={key} className="template-check">
                <RoundCheck checked={block.fields.includes(key)}
                  onChange={(event) => onChange({ ...block, fields: event.target.checked ? [...block.fields, key] : block.fields.filter((one) => one !== key) })} />
                {" "}{fieldLabels[key]}
              </label>
            ))}
          </fieldset>
          <label className="template-check"><RoundCheck checked={block.schedule} onChange={(event) => onChange({ ...block, schedule: event.target.checked })} /> <T id="templates.settings.schedule">Schedule rows</T></label>
        </>
      )}
      {block.kind === "priced" && (
        <>
          <Labelled label={<T id="templates.settings.section">Section</T>}>
            <Dropdown aria-label="Section" value={block.section} onChange={(event) => onChange({ ...block, section: event.target.value as (typeof pricedSections)[number] })}>
              {pricedSections.map((section) => <option key={section} value={section}>{pricedSectionLabelsFor(documentType)[section]}</option>)}
            </Dropdown>
          </Labelled>
          {heading(block.heading)}
          {/* A BEO never prints an empty section, so there is nothing to choose. */}
          {documentType === "beo"
            ? <p className="muted template-header-note"><T id="templates.settings.beo-empty-note">On BEOs a section with nothing in it isn't printed</T></p>
            : <label className="template-check"><RoundCheck checked={block.optional} onChange={(event) => onChange({ ...block, optional: event.target.checked })} /> <T id="templates.settings.optional">Optional (printed only when it has lines)</T></label>}
          <Labelled label={<T id="templates.settings.aliases">Headings the import also recognises (comma separated)</T>}>
            <input aria-label="Also recognised headings" value={block.aliases.join(", ")}
              onChange={(event) => onChange({ ...block, aliases: event.target.value.split(",").map((one) => one.trim()).filter(Boolean) })} />
          </Labelled>
        </>
      )}
      {(block.kind === "team") && heading(block.heading)}
      {block.kind === "custom" && nameInput(block.name)}
      {block.kind === "photos" && (
        <>
          {heading(block.heading)}
          <Labelled label={<T id="templates.settings.max-photos">Most photos</T>}>
            <input aria-label="Most photos" type="number" min={1} max={60} value={block.maxPhotos} onChange={(event) => onChange({ ...block, maxPhotos: Math.max(1, Math.min(60, Number(event.target.value) || 1)) })} />
          </Labelled>
          <Labelled label={<T id="templates.settings.per-row">Photos per row</T>}>
            <input aria-label="Photos per row" type="number" min={1} max={4} value={block.perRow} onChange={(event) => onChange({ ...block, perRow: Math.max(1, Math.min(4, Number(event.target.value) || 1)) })} />
          </Labelled>
        </>
      )}
      {block.kind === "breakdown" && (
        <>
          {heading(block.heading)}
          <Adjustments rows={block.adjustments} onChange={(adjustments) => onChange({ ...block, adjustments })} />
        </>
      )}
      {block.kind === "page_break" && <p className="muted"><T id="templates.settings.page-break">The next block starts a new page.</T></p>}
    </div>
  );
}

function Adjustments({ rows, onChange }: { rows: Adjustment[]; onChange: (rows: Adjustment[]) => void }) {
  const update = (index: number, change: Partial<Adjustment>) => onChange(rows.map((row, at) => (at === index ? { ...row, ...change } : row)));
  return (
    <div className="template-adjustments">
      <h4><T id="templates.settings.adjustments">Default fees, discounts and taxes</T></h4>
      {rows.map((row, index) => (
        <div key={row.id} className="template-adjustment">
          <input aria-label={`Name of fee, discount or tax ${index + 1}`} value={row.label} maxLength={100} onChange={(event) => update(index, { label: event.target.value })} />
          <Dropdown aria-label={`Kind of ${row.label || `row ${index + 1}`}`} value={row.type} onChange={(event) => update(index, { type: event.target.value as Adjustment["type"] })}>
            {adjustmentTypes.map((type) => <option key={type} value={type}>{type === "fee" ? "Fee" : type === "discount" ? "Discount" : "Tax"}</option>)}
          </Dropdown>
          <Dropdown aria-label={`Percent or amount for ${row.label || `row ${index + 1}`}`} value={row.mode}
            onChange={(event) => update(index, { mode: event.target.value as Adjustment["mode"], amount: 0 })}>
            <option value="percent">Percent</option>
            <option value="fixed">Fixed amount ($)</option>
          </Dropdown>
          <input aria-label={`Amount for ${row.label || `row ${index + 1}`}`} inputMode="decimal"
            value={row.mode === "percent" ? String(row.amount) : (row.amount / 100).toFixed(2)}
            onChange={(event) => {
              const value = Number(event.target.value.replace(/[$,%\s]/g, ""));
              if (Number.isFinite(value) && value >= 0) update(index, { amount: row.mode === "percent" ? Math.min(100, value) : Math.round(value * 100) });
            }} />
          <Dropdown aria-label={`Applies to for ${row.label || `row ${index + 1}`}`} value={row.appliesTo === "all" ? "all" : row.appliesTo.join(",")}
            onChange={(event) => update(index, { appliesTo: event.target.value === "all" ? "all" : event.target.value.split(",") as Adjustment["appliesTo"] })}>
            <option value="all">All sections</option>
            <option value="catering_quote,drinks,staffing">Food, Drinks and Staffing</option>
            {pricedSections.map((section) => <option key={section} value={section}>{`${pricedSectionLabels[section]} only`}</option>)}
            {row.appliesTo !== "all" && row.appliesTo.length > 1 && row.appliesTo.join(",") !== "catering_quote,drinks,staffing" && (
              <option value={row.appliesTo.join(",")}>{row.appliesTo.map((section) => pricedSectionLabels[section]).join(", ")}</option>
            )}
          </Dropdown>
          <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${row.label || `row ${index + 1}`}`} onClick={() => onChange(rows.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden /></Button>
        </div>
      ))}
      <Button variant="ghost" disabled={rows.length >= 20} onClick={() => onChange([...rows, { id: newId("adjustment"), label: "New fee", type: "fee", mode: "percent", amount: 0, appliesTo: "all" }])}>
        <Plus size={14} aria-hidden /><T id="templates.settings.add-adjustment">Add fee, discount or tax</T>
      </Button>
    </div>
  );
}

function StyleSettings({ templateId, documentType, style, pictureUrls, onPicture, onChange }: {
  templateId: string;
  documentType: DocumentType;
  style: TemplateStyle;
  pictureUrls: Record<string, string>;
  onPicture: (attachmentId: string, url: string) => void;
  onChange: (style: TemplateStyle) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"logo" | "watermark" | null>(null);
  const upload = async (which: "logo" | "watermark", file: File) => {
    setBusy(which);
    setError("");
    try {
      const made = await uploadAttachment(file, { recordType: "document", recordId: templateId, group: "template", caption: which === "logo" ? "Template logo" : "Template watermark" });
      const url = made.urls.display ?? made.urls.original ?? made.urls.thumb;
      if (url) onPicture(made.id, url);
      onChange({ ...style, [which]: { attachmentId: made.id, fileName: made.fileName } });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const font = (key: "bodyFont" | "headingFont", label: string) => (
    <Dropdown aria-label={label} value={style[key]} onChange={(event) => onChange({ ...style, [key]: event.target.value as TemplateStyle["bodyFont"] })}>
      {templateFonts.map((one) => <option key={one} value={one}>{one}</option>)}
    </Dropdown>
  );
  const colour = (key: "accent" | "highlight" | "categoryFill" | "totalFill", label: string) => (
    <input aria-label={label} type="color" value={style[key]} onChange={(event) => onChange({ ...style, [key]: event.target.value })} />
  );
  const picture = (which: "logo" | "watermark") => {
    const current = style[which];
    return (
      <span className="template-picture">
        {current && pictureUrls[current.attachmentId] ? <img src={pictureUrls[current.attachmentId]} alt={which === "logo" ? "Logo" : "Watermark"} /> : null}
        <label className="btn btn-outline">
          <Upload size={14} aria-hidden />{busy === which ? <T id="templates.style.uploading">Uploading…</T> : <T id="templates.style.upload">Upload</T>}
          <input type="file" accept="image/png,image/jpeg" hidden aria-label={which === "logo" ? "Upload logo" : "Upload watermark"}
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(which, file); }} />
        </label>
        {current && <Button variant="ghost" onClick={() => onChange({ ...style, [which]: null })}><T id="templates.style.remove">Remove</T></Button>}
      </span>
    );
  };
  // The Style tab's settings, no longer folded under the blocks.
  return (
    <div className="template-style">
      <Labelled label={<T id="templates.style.body-font">Body font</T>}>{font("bodyFont", "Body font")}</Labelled>
      <Labelled label={<T id="templates.style.heading-font">Heading font</T>}>{font("headingFont", "Heading font")}</Labelled>
      {/* How the Catering quote prints its menu (proposals). */}
      {documentType === "proposal" && (
        <Labelled label={<T id="templates.style.menu-layout">Menu layout</T>}>
          <Dropdown aria-label="Menu layout" value={style.menuLayout ?? "grouped"} onChange={(event) => onChange({ ...style, menuLayout: event.target.value as TemplateStyle["menuLayout"] })}>
            {menuLayouts.map((one) => <option key={one} value={one}>{menuLayoutLabels[one]}</option>)}
          </Dropdown>
        </Labelled>
      )}
      <Labelled label={<T id="templates.style.accent">Text and heading colour</T>}>{colour("accent", "Text and heading colour")}</Labelled>
      <Labelled label={<T id="templates.style.highlight">Sub-heading highlight</T>}>{colour("highlight", "Sub-heading highlight")}</Labelled>
      <Labelled label={<T id="templates.style.category">Category rows</T>}>{colour("categoryFill", "Category row colour")}</Labelled>
      <Labelled label={<T id="templates.style.total">Total rows</T>}>{colour("totalFill", "Total row colour")}</Labelled>
      <Labelled label={<T id="templates.style.logo">Logo (banner on page 1)</T>}>{picture("logo")}</Labelled>
      <Labelled label={<T id="templates.style.watermark">Watermark (every page)</T>}>{picture("watermark")}</Labelled>
      <Labelled label={<T id="templates.style.opacity">Watermark opacity (%)</T>}>
        <input aria-label="Watermark opacity" type="number" min={2} max={100} value={Math.round(style.watermarkOpacity * 100)}
          onChange={(event) => onChange({ ...style, watermarkOpacity: Math.max(0.02, Math.min(1, (Number(event.target.value) || 28) / 100)) })} />
      </Labelled>
      <ErrorText message={error} />
    </div>
  );
}

function Versions({ template }: { template: DocumentTemplate }) {
  return (
    <section className="template-versions" aria-label="Versions">
      <h3><T id="templates.versions.title">Versions</T></h3>
      {template.versions.length === 0 ? <p className="muted"><T id="templates.versions.none">Not published yet.</T></p> : (
        <ol>
          {template.versions.map((version) => (
            <li key={version.id}>
              <strong><T id="templates.versions.number" values={{ number: version.number }}>{"Version {number}"}</T></strong>
              {version.id === template.liveVersion?.id && <span className="badge"><T id="templates.versions.live">Live</T></span>}
              <small className="muted">
                {" "}{formatBusinessDateTime(new Date(version.publishedAt))}{version.publishedBy ? ` · ${version.publishedBy}` : ""}{" · "}
                <T id="templates.versions.used" values={{ count: version.usedBy }}>{"used by {count} proposal versions"}</T>
              </small>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function SamplePreview({ template, content, pictureUrls }: { template: DocumentTemplate; content: TemplateContent; pictureUrls: Record<string, string> }) {
  const [pictures, setPictures] = useState<Map<string, DocImage> | null>(null);
  useEffect(() => {
    let live = true;
    void loadPictures(pictureUrls).then((loaded) => { if (live) setPictures(loaded); });
    return () => { live = false; };
  }, [pictureUrls]);
  // undefined: the draft has problems (listed above the builder) and can't be drawn.
  const model = useMemo(() => {
    if (!pictures) return null;
    const checked = templateContentSchema.safeParse(content);
    if (!checked.success) return undefined;
    const parsed = checked.data;
    if (template.documentType === "invoice") return buildInvoiceModel(sampleInvoice(parsed));
    const document = sampleDocument({ id: "00000000-0000-4000-8000-000000000000", templateId: template.id, number: template.liveVersion?.number ?? 1 });
    const picture = (one: TemplateStyle["logo"]) => (one ? pictures.get(one.attachmentId) ?? null : null);
    return buildProposalModel({
      template: { content: parsed },
      document,
      values: SAMPLE_EVENT_VALUES,
      title: SAMPLE_EVENT_VALUES.eventTitle,
      guestCount: 45,
      salesperson: SAMPLE_SALESPERSON,
      // The Your fields use the same invented person.
      you: SAMPLE_SALESPERSON,
      images: { logo: picture(parsed.style.logo), watermark: picture(parsed.style.watermark), photos: new Map() },
    });
  }, [pictures, content, template.id, template.documentType, template.liveVersion?.number]);
  if (model === undefined) return <p className="muted template-preview-problems"><T id="templates.preview.problems">The preview shows again once the problems above are fixed.</T></p>;
  return <DocumentPreview model={model} />;
}
