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
  eventPartNames,
  eventParts,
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
  type EventPart,
  type PricedSection,
  type TemplateBlock,
  type TemplateColors,
  type TemplateContent,
  type TemplateStyle,
  type TemplateSummary,
} from "../../../../shared/document-template";
import { besideOf, inPairsOf, moveRow, moveRowTo, withoutSection } from "../../../../shared/section-layout";
import { formatBusinessDateTime } from "../../../../shared/time";
import { Plural, T, useCopy } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import type { CodeColumns } from "../../../app/live-edit/layout-state";
import { useDebounced } from "../../../app/paging";
import { useResource } from "../../../app/useResource";
import { usePermissions } from "../../../app/permissions";
import { flushSync } from "react-dom";
import { Link } from "react-router-dom";
import { Button, EmptyState, ErrorText, LoadingSkeleton, Tabs, UnsavedLeaveGuard } from "../../../components/shared";
import { Dropdown } from "../../../components/ui/Dropdown";
import { RoundCheck } from "../../../components/ui/round-check";
import { uploadAttachment } from "../../../services/attachments";
import { documentTemplatesApi } from "../../../services/document-templates";
import { changedTemplate, type LayoutHost } from "../../documents/layout-mode/host";
import { useDocumentHistory } from "../../documents/layout-mode/history";
import { LayoutMode } from "../../documents/layout-mode/layout-mode";
import { DocumentPreview } from "../../documents/render/document-preview";
import { buildProposalModel, type RenderInput } from "../../../../shared/proposal-model";
import { sampleBeo } from "../../documents/render/sample-beo";
import { SAMPLE_EVENT_VALUES, SAMPLE_SALESPERSON, sampleDocument, sampleInvoice } from "../../documents/render/sample";
import { loadPictures } from "../../documents/render/structured-files";
import type { DocImage } from "../../../../shared/doc-model";
import { RichField } from "../../sales/structured-editor/rich-field";
import { RichView } from "../../sales/structured-editor/rich-view";
import { useWiderThan } from "../../sales/structured-editor/editor-chrome";
import { AutomatedEmailsPage } from "./automated-emails";
import { SaveMessages, useSaveState } from "./common";
import { EmailTemplatesSection } from "./email-templates";
import { StartingLines } from "./starting-lines";
import { SubTabs } from "./sub-tabs";
import { TemplateEventTypes } from "./template-event-types";
import { sureToDeleteTemplate, TemplateTags } from "./template-parts";
import "../../sales/structured-editor/structured-editor.css";
import "./templates.css";

// Company Settings › Templates, in sub-tabs: Templates and, for the people who
// keep the company's email templates (email_templates.manage), Automated
// emails (automated-emails.tsx). Someone with only the first sees no tab row.
//
// Templates (Admin). The templates (left), the selected
// template's blocks in order (center) and the selected block's settings
// (right). The list is a column beside the builder on a wide page and
// a dropdown above it on a narrow one; the builder has Blocks and Style tabs and
// the sample preview beside it when there is room. A person's own proposal
// templates open in the same builder from Settings › My Templates
// (my-templates.tsx), without the style settings (their style follows a company
// template). Edits make a draft; Publish makes it the live version. Each document
// type has one default. Preview with a sample event renders the draft as the
// client will receive it.

const newId = (kind: string) => `${kind}-${crypto.randomUUID().slice(0, 8)}`;

// The Blocks list names each block in sentence case ("Setup /
// decor"); the printed heading keeps the template's own capitals. A
// BEO's or an invoice's section from the event is named for the part it shows
// (Food, Drinks, Staff, Pull List).
const listName = (block: TemplateBlock, documentType: DocumentType) => {
  if (block.kind === "priced" && documentType !== "proposal") return eventPartLabels[block.section];
  if (block.kind === "event") return eventPartNames[block.part];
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
  columns: [["templates"], ["builder"]],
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
    ...(can("email_templates.manage") ? [{ tab: "automated-emails", name: "Automated Emails", page: <AutomatedEmailsPage /> }] : []),
  ]} />;
}

function TemplatesPage() {
  const { actor, can } = usePermissions();
  // The Admin keeps the company's document templates; everyone here, the email
  // templates.
  const documents = can("settings.manage");
  const list = useResource(["document-templates"], documentTemplatesApi.list, { enabled: documents });
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const roomy = useWiderThan(frame, TWO_COLUMNS_MIN);
  const screenWide = useSyncExternalStore(watchScreen, wideScreen, () => true);
  const wide = roomy && screenWide;
  const personalHeading = useCopy("templates.list.personal", "Personal Proposal Templates");
  const company = inListOrder((list.data ?? []).filter((one) => !one.owner));
  // Everyone else's personal proposal templates; the Admin's own are in My Templates.
  const personal = inListOrder((list.data ?? []).filter((one) => one.owner && one.owner.id !== actor?.userId));
  // The page opens on the first template listed (the default proposal).
  const current = selected ?? company[0]?.id ?? null;
  const picked = (id: string | null) => { list.reload(); setSelected(id); };
  const groups: TemplateGroup[] = [
    ...documentTypes.map((type) => ({ key: type, heading: documentTypeLabels[type], rows: company.filter((one) => one.documentType === type) })),
    ...(personal.length ? [{ key: "personal", heading: personalHeading, rows: personal, showOwner: true }] : []),
  ];
  return (
    <div ref={setFrame} className="templates-page">
      <PageGrid pageKey="settings.templates" columns={wide ? twoColumns : undefined}>
        {documents && <Block id="templates" name="Templates" h={14}>
          <section className="template-list" aria-label="Templates">
            <div className="template-list-head">
              <h2><T id="templates.list.title">Templates</T></h2>
              {!adding && <Button variant="outline" className="template-list-add" onClick={() => setAdding(true)}><Plus size={14} aria-hidden /><T id="templates.new.open">New Template</T></Button>}
            </div>
            {adding && <NewTemplate templates={company} onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); picked(id); }} />}
            {list.error ? <ErrorText message={list.error} /> : !list.data ? <LoadingSkeleton compact /> : wide
              ? <TemplateLists groups={groups} current={current} onPick={setSelected} />
              : <TemplatePicker groups={groups} current={current} onPick={setSelected} />}
            {/* Uploaded template files live in Documents › Templates. */}
            {can("attachments.read") && <Link className="template-list-files" to="/documents/templates"><T id="templates.list.files-link">Uploaded Template Files</T></Link>}
          </section>
        </Block>}
        {documents && <Block id="builder" name="Template Builder" h={40}>
          {current
            ? <TemplateBuilder key={current} id={current} onChanged={() => list.reload()} onRemoved={() => picked(null)} onPromoted={picked} />
            : <EmptyState icon={FileText} title={<T id="templates.builder.none">Pick a template</T>} />}
        </Block>}
        <Block id="email-templates" name="Email Templates" h={18}>
          <EmailTemplatesSection />
        </Block>
      </PageGrid>
    </div>
  );
}

type TemplateGroup = { key: string; heading: string; rows: TemplateSummary[]; showOwner?: boolean };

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
      <input aria-label="Template Name" placeholder={namePlaceholder} data-copy-id="templates.new.name.placeholder" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
      <Dropdown aria-label="Document Type" value={type} onChange={(event) => { setType(event.target.value as DocumentType); setCopyFrom(""); }}>
        {documentTypes.map((one) => <option key={one} value={one}>{documentTypeLabels[one]}</option>)}
      </Dropdown>
      <Dropdown aria-label="Start From" value={copyFrom} onChange={(event) => setCopyFrom(event.target.value)}>
        <option value="">The Base Default</option>
        {templates.filter((one) => one.documentType === type).map((one) => <option key={one.id} value={one.id}>{`A Copy of ${one.name}`}</option>)}
      </Dropdown>
      <Button type="submit" disabled={save.busy || !name.trim()}><T id="templates.new.create">Create</T></Button>
      <Button type="button" variant="ghost" shortcut="cancel-editing" data-drops="" onClick={onClose}><T id="templates.new.cancel">Cancel</T></Button>
      <SaveMessages error={save.error} notice={save.notice} />
    </form>
  );
}

const builderTabs = ["Blocks", "Style", "Layout"] as const;
type BuilderTab = (typeof builderTabs)[number];
// The builder's width from which the preview fits beside it (the page 1440
// wide and up, with the list beside the builder).
const SIDE_PREVIEW_MIN = 740;
const PREVIEW_DELAY_MS = 300;

// `asksToLeave`: the builder is a page of its own, so leaving it with unsaved
// changes asks first.
export function TemplateBuilder({ id, onChanged, onRemoved, onPromoted, asksToLeave = false }: {
  id: string;
  onChanged: () => void;
  onRemoved: () => void;
  onPromoted: (id: string) => void;
  asksToLeave?: boolean;
}) {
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

  const history = useDocumentHistory(content, (next) => {
    setContent(next);
    setDirty(true);
  });

  if (loaded.error) return <ErrorText message={loaded.error} />;
  if (!template || !content) return <LoadingSkeleton />;

  const blocks = content.blocks;
  const block = blocks.find((one) => one.id === selectedBlock) ?? null;
  // Someone else's personal template (the Admin reading it) can't change here.
  const mine = template.canEdit;
  const edit = (next: TemplateContent) => { if (mine) history.change(next, "content"); };
  const setBlocks = (next: TemplateBlock[]) => edit({ ...content, blocks: next });
  const updateBlock = (changed: TemplateBlock) => setBlocks(blocks.map((one) => (one.id === changed.id ? changed : one)));
  // Two sections side by side are listed one after the other and move together.
  const layout = content.layout;
  const pairs = inPairsOf(blocks, layout);
  const reorder = (id: string, next: TemplateBlock[]) => {
    if (next.every((one, at) => one.id === blocks[at].id)) return;
    setBlocks(next);
    // Keep the moved block focused, so the keys can keep moving it.
    requestAnimationFrame(() => rows.current[next.findIndex((one) => one.id === id)]?.focus());
  };
  const step = (id: string, by: -1 | 1) => reorder(id, moveRow(blocks, layout, id, by));
  const inPair = (at: number, id: string) => [pairs.at(at)?.left.id, pairs.at(at)?.right?.id].includes(id);
  // A copy goes after its row, at full width; without one of a row, the other has the full width.
  const duplicate = (one: TemplateBlock) => {
    const row = pairs.find(({ left, right }) => left.id === one.id || right?.id === one.id)!;
    const after = blocks.findIndex(({ id }) => id === (row.right ?? row.left).id) + 1;
    setBlocks([...blocks.slice(0, after), { ...structuredClone(one), id: newId(one.kind) }, ...blocks.slice(after)]);
  };
  const removeBlock = (one: TemplateBlock) => {
    edit({ ...content, blocks: blocks.filter(({ id }) => id !== one.id), ...(layout && { layout: withoutSection(blocks, layout, one.id) }) });
    if (selectedBlock === one.id) setSelectedBlock(null);
  };
  const onRowKey = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (event.target !== event.currentTarget) return;
    if (event.altKey && event.key === "ArrowUp") { event.preventDefault(); step(blocks[index].id, -1); }
    else if (event.altKey && event.key === "ArrowDown") { event.preventDefault(); step(blocks[index].id, 1); }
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
    if (!(await sureToDeleteTemplate()) || !(await save.run(() => documentTemplatesApi.archive(id), "Deleted."))) return;
    // Nothing is left to save, so leaving doesn't ask.
    flushSync(() => setDirty(false));
    onRemoved();
  };
  const promote = () => save.run(async () => {
    const made = await documentTemplatesApi.promote(id);
    onPromoted(made.id);
  }, "Made a company template.");

  // Layout shows the pages itself, on the builder's whole width; an invoice has none.
  const tabs = builderTabs.filter((one) => one !== "Layout" || template.documentType !== "invoice");
  const showPanel = roomy && panel && tab !== "Layout";
  const kindLabel = (kind: BlockKind) => blockKindLabelFor(kind, template.documentType);
  const nameOf = (one: TemplateBlock) => listName(one, template.documentType);
  const besideName = (one: TemplateBlock) => { const other = besideOf(blocks, layout, one.id); return other && nameOf(other); };
  // A proposal's and an invoice's sections are priced; a BEO's are whatever its event has.
  const addable = blockKinds.filter((kind) => kind !== (template.documentType === "beo" ? "priced" : "event") && (kind !== "custom" || !blocks.some((one) => one.kind === "custom")));

  return (
    <div ref={setRoot} className="template-builder">
      {asksToLeave && dirty && <UnsavedLeaveGuard dirty />}
      {preview && !roomy ? (
        <div className="structured-preview">
          <div className="structured-preview-bar">
            <Button variant="outline" onClick={() => setPreview(false)}><ArrowLeft size={14} aria-hidden /><T id="templates.preview.back">Back to Builder</T></Button>
            <span className="muted"><T id="templates.preview.note">The draft with an invented sample event.</T></span>
          </div>
          <SamplePreview template={template} content={content} pictureUrls={pictureUrls} />
        </div>
      ) : <>
        <div className="template-builder-head">
          <div className="template-builder-title">
            <input aria-label="Template Name" className="template-name" value={name} maxLength={120} readOnly={!mine} onChange={(event) => { setName(event.target.value); setDirty(true); }} />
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
              <Button shortcut="save" variant="outline" disabled={save.busy || !dirty || problems.length > 0} onClick={() => void saveDraft()}><T id="templates.builder.save">Save Draft</T></Button>
              <Button disabled={save.busy || problems.length > 0 || (!dirty && !template.unpublished)} onClick={() => void publish()}><T id="templates.builder.publish">Publish</T></Button>
            </>}
            {!template.owner && <Button variant="outline" disabled={save.busy || template.isDefault || !template.liveVersion} onClick={() => void makeDefault()}><Star size={14} aria-hidden /><T id="templates.builder.make-default">Make Default</T></Button>}
            {template.owner && can("settings.manage") && <Button variant="outline" disabled={save.busy} onClick={() => void promote()}><T id="templates.builder.make-company">Make Company Template</T></Button>}
            {template.owner && mine && <Button variant="destructive-outline" disabled={save.busy} onClick={() => void remove()}><Trash2 size={14} aria-hidden /><T id="templates.builder.delete">Delete</T></Button>}
          </div>
        </div>
        <SaveMessages error={save.error} notice={save.notice} />
        {template.documentType === "beo" && can("settings.manage") && <TemplateEventTypes template={template} onChanged={onChanged} />}
        {problems.length > 0 && <ul role="alert" className="error-message">{[...new Set(problems)].map((problem) => <li key={problem}>{problem}</li>)}</ul>}
        {/* The Blocks and Style panels are inside the page's sub-tab panel,
            which has the id these tabs name (sub-panel). */}
        <div className="template-builder-bar">
          <Tabs sub label="Template Builder" copyKey="templates.builder" tabs={[...tabs]} value={tab} onChange={(next) => setTab(next as BuilderTab)} />
          {tab === "Layout" ? null : roomy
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
                      className={`template-block-row structured-kind-${one.kind === "event" ? "priced" : one.kind}${one.id === selectedBlock ? " is-selected" : ""}`}
                      aria-label={`${nameOf(one)}, ${kindLabel(one.kind)}, block ${index + 1} of ${blocks.length}${besideName(one) ? `, beside ${besideName(one)}` : ""}`}
                      aria-current={one.id === selectedBlock || undefined}
                      onClick={() => setSelectedBlock(one.id)} onKeyDown={(event) => onRowKey(event, index)}
                      onDragStart={() => { dragFrom.current = index; }}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => { event.preventDefault(); if (dragFrom.current !== null && dragFrom.current !== index) reorder(blocks[dragFrom.current].id, moveRowTo(blocks, layout, blocks[dragFrom.current].id, one.id)); dragFrom.current = null; }}>
                      <GripVertical size={14} aria-hidden className="muted" />
                      <span className="template-block-text">
                        <span className="template-block-name">{nameOf(one)}</span>
                        <small className="muted template-block-kind">
                          {besideName(one) ? <T id="templates.blocks.beside" values={{ name: besideName(one)! }}>{"Prints beside {name}"}</T> : kindLabel(one.kind)}
                        </small>
                      </span>
                      {mine && <span className="template-block-tools">
                        <Button variant="ghost" size="icon" aria-label={`Move ${nameOf(one)} Up`} disabled={inPair(0, one.id)} onClick={(event) => { event.stopPropagation(); step(one.id, -1); }}><ArrowUp size={14} aria-hidden /></Button>
                        <Button variant="ghost" size="icon" aria-label={`Move ${nameOf(one)} Down`} disabled={inPair(-1, one.id)} onClick={(event) => { event.stopPropagation(); step(one.id, 1); }}><ArrowDown size={14} aria-hidden /></Button>
                        <Button variant="ghost" size="icon" aria-label={`Duplicate ${nameOf(one)}`} disabled={one.kind === "custom"}
                          onClick={(event) => { event.stopPropagation(); duplicate(one); }}><Copy size={14} aria-hidden /></Button>
                        <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${nameOf(one)}`} disabled={blocks.length === 1}
                          onClick={(event) => { event.stopPropagation(); removeBlock(one); }}><Trash2 size={14} aria-hidden /></Button>
                      </span>}
                    </li>
                  ))}
                </ol>
                {mine && <Dropdown aria-label="Add Block" value="" onChange={(event) => {
                  const kind = event.target.value as BlockKind;
                  if (!kind) return;
                  const made = newBlock(kind, newId(kind));
                  setBlocks([...blocks, made]);
                  setSelectedBlock(made.id);
                }}>
                  <option value="">Add Block…</option>
                  {addable.map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
                </Dropdown>}
              </section>
              <section className="template-settings" aria-label="Block Settings">
                {block ? <fieldset className="template-settings-fields" disabled={!mine}><BlockSettings block={block} documentType={template.documentType} style={content.style} pictureUrls={pictureUrls} editable={mine} onChange={updateBlock} /></fieldset> : <p className="muted"><T id="templates.settings.pick">Pick a block to see its settings.</T></p>}
                <Versions template={template} />
              </section>
            </div>
            {tab === "Layout" && (
              <div role="tabpanel" aria-labelledby="subtab-Layout">
                <TemplateLayout template={template} content={content} pictureUrls={pictureUrls} editable={mine && !save.busy} history={history.controls}
                  onChange={(made, step) => { if (mine && history.now.current) history.change(changedTemplate(history.now.current, made), step); }}
                  onPictures={(urls) => setPictureUrls((current) => ({ ...current, ...urls }))} />
              </div>
            )}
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

// A BEO's section from the event, priced on a proposal or not: another part gives the
// block that part's own name, unless it was renamed.
const isPriced = (part: string): part is PricedSection => (pricedSections as readonly string[]).includes(part);
function withPart(block: TemplateBlock, part: PricedSection | EventPart): TemplateBlock {
  if (block.kind !== "priced" && block.kind !== "event") return block;
  const before = block.kind === "priced" ? eventPartLabels[block.section] : eventPartNames[block.part];
  const heading = block.heading.toLowerCase() === before.toLowerCase() ? (isPriced(part) ? eventPartLabels[part] : eventPartNames[part]) : block.heading;
  return isPriced(part)
    ? { id: block.id, kind: "priced", section: part, heading, optional: false, aliases: block.kind === "priced" ? block.aliases : [] }
    : { id: block.id, kind: "event", part, heading };
}

function BlockSettings({ block, documentType, style, pictureUrls, editable, onChange }: { block: TemplateBlock; documentType: DocumentType; style: TemplateStyle; pictureUrls: Record<string, string>; editable: boolean; onChange: (block: TemplateBlock) => void }) {
  const inColor = Boolean(style.colors);
  const heading = (value: string) => (
    <Labelled label={<T id="templates.settings.heading">Heading</T>}>
      <input aria-label="Heading" value={value} maxLength={120} onChange={(event) => onChange({ ...block, heading: event.target.value } as TemplateBlock)} />
    </Labelled>
  );
  const nameInput = (value: string) => (
    <Labelled label={<T id="templates.settings.name">Name</T>}>
      <input aria-label="Block Name" value={value} maxLength={120} onChange={(event) => onChange({ ...block, name: event.target.value } as TemplateBlock)} />
    </Labelled>
  );
  return (
    <div className="template-block-settings">
      <h3>{blockKindLabelFor(block.kind, documentType)}</h3>
      {block.kind === "locked" && (
        <>
          {nameInput(block.name)}
          {/* Where a BEO's header prints follows its look, so BEO templates
              say so instead of offering the every-page header. */}
          {documentType === "beo"
            ? (!inColor || block.repeat) && (
              <p className="muted template-header-note">
                {inColor ? <T id="templates.settings.beo-band-note">Prints at the right of the band at the top of every page</T>
                  : <T id="templates.settings.beo-header-note">On BEOs the header prints on the first page only</T>}
              </p>
            )
            : <label className="template-check"><RoundCheck checked={block.repeat} onChange={(event) => onChange({ ...block, repeat: event.target.checked })} /> <T id="templates.settings.repeat">Print At the Top of Every Page (Page Header)</T></label>}
          {/* The contract ends with the client's and the company's signature and date lines. */}
          {documentType === "proposal" && !block.repeat && (
            <label className="template-check"><RoundCheck checked={Boolean(block.signatureLines)} onChange={(event) => onChange({ ...block, signatureLines: event.target.checked })} /> <T id="templates.settings.signature-lines">Signature Lines</T></label>
          )}
          <RichField key={block.id} label={`Text of ${block.name || "locked text"}`} value={block.content} style={style} pictures={pictureUrls} tokens onChange={(content) => onChange({ ...block, content })} />
          <details>
            <summary><T id="templates.settings.as-printed">How It Reads</T></summary>
            <RichView doc={block.content} pictures={pictureUrls} tokens="chips" />
          </details>
        </>
      )}
      {block.kind === "fields" && (
        <>
          {nameInput(block.name)}
          <fieldset className="template-checks">
            <legend><T id="templates.settings.fields">Fields, in This Order</T></legend>
            {fieldsBlockFields.map((key) => (
              <label key={key} className="template-check">
                <RoundCheck checked={block.fields.includes(key)}
                  onChange={(event) => onChange({ ...block, fields: event.target.checked ? [...block.fields, key] : block.fields.filter((one) => one !== key) })} />
                {" "}{fieldLabels[key]}
              </label>
            ))}
          </fieldset>
          <label className="template-check"><RoundCheck checked={block.schedule} onChange={(event) => onChange({ ...block, schedule: event.target.checked })} /> <T id="templates.settings.schedule">Schedule Rows</T></label>
        </>
      )}
      {(block.kind === "priced" || block.kind === "event") && (
        <>
          <Labelled label={<T id="templates.settings.section">Section</T>}>
            {documentType === "beo"
              ? (
                <Dropdown aria-label="Section" value={block.kind === "event" ? block.part : block.section} onChange={(event) => onChange(withPart(block, event.target.value as PricedSection | EventPart))}>
                  {pricedSections.map((section) => <option key={section} value={section}>{eventPartLabels[section]}</option>)}
                  {eventParts.map((part) => <option key={part} value={part}>{eventPartNames[part]}</option>)}
                </Dropdown>
              )
              : block.kind === "priced" && (
                <Dropdown aria-label="Section" value={block.section} onChange={(event) => onChange({ ...block, section: event.target.value as PricedSection })}>
                  {pricedSections.map((section) => <option key={section} value={section}>{pricedSectionLabelsFor(documentType)[section]}</option>)}
                </Dropdown>
              )}
          </Labelled>
          {heading(block.heading)}
        </>
      )}
      {block.kind === "event" && <p className="muted template-header-note"><T id="templates.settings.beo-empty-note">On BEOs a section with nothing in it isn't printed</T></p>}
      {block.kind === "event" && block.part === "run_of_show" && <StartingLines rows={block.rows ?? []} editable={editable} onChange={(rows) => onChange({ ...block, rows })} />}
      {block.kind === "priced" && (
        <>
          {/* A BEO never prints an empty section, so there is nothing to choose. */}
          {documentType === "beo"
            ? (
              <p className="muted template-header-note">
                {inColor && block.section === "drinks" ? <T id="templates.settings.beo-drinks-note">With no drinks it prints "No Drinks Added"</T>
                  : <T id="templates.settings.beo-empty-note">On BEOs a section with nothing in it isn't printed</T>}
              </p>
            )
            : <label className="template-check"><RoundCheck checked={block.optional} onChange={(event) => onChange({ ...block, optional: event.target.checked })} /> <T id="templates.settings.optional">Optional (Printed Only When It Has Lines)</T></label>}
          <Labelled label={<T id="templates.settings.aliases">Headings the Import Also Recognises (Comma Separated)</T>}>
            <input aria-label="Also Recognised Headings" value={block.aliases.join(", ")}
              onChange={(event) => onChange({ ...block, aliases: event.target.value.split(",").map((one) => one.trim()).filter(Boolean) })} />
          </Labelled>
        </>
      )}
      {(block.kind === "team") && heading(block.heading)}
      {block.kind === "custom" && nameInput(block.name)}
      {block.kind === "photos" && (
        <>
          {heading(block.heading)}
          <Labelled label={<T id="templates.settings.max-photos">Most Photos</T>}>
            <input aria-label="Most Photos" type="number" min={1} max={60} value={block.maxPhotos} onChange={(event) => onChange({ ...block, maxPhotos: Math.max(1, Math.min(60, Number(event.target.value) || 1)) })} />
          </Labelled>
          <Labelled label={<T id="templates.settings.per-row">Photos Per Row</T>}>
            <input aria-label="Photos Per Row" type="number" min={1} max={4} value={block.perRow} onChange={(event) => onChange({ ...block, perRow: Math.max(1, Math.min(4, Number(event.target.value) || 1)) })} />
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
      <h4><T id="templates.settings.adjustments">Default Fees, Discounts and Taxes</T></h4>
      {rows.map((row, index) => (
        <div key={row.id} className="template-adjustment">
          <input aria-label={`Name of Fee, Discount or Tax ${index + 1}`} value={row.label} maxLength={100} onChange={(event) => update(index, { label: event.target.value })} />
          <Dropdown aria-label={`Kind of ${row.label || `row ${index + 1}`}`} value={row.type} onChange={(event) => update(index, { type: event.target.value as Adjustment["type"] })}>
            {adjustmentTypes.map((type) => <option key={type} value={type}>{type === "fee" ? "Fee" : type === "discount" ? "Discount" : "Tax"}</option>)}
          </Dropdown>
          <Dropdown aria-label={`Percent or Amount for ${row.label || `row ${index + 1}`}`} value={row.mode}
            onChange={(event) => update(index, { mode: event.target.value as Adjustment["mode"], amount: 0 })}>
            <option value="percent">Percent</option>
            <option value="fixed">Fixed Amount ($)</option>
          </Dropdown>
          <input aria-label={`Amount for ${row.label || `row ${index + 1}`}`} inputMode="decimal"
            value={row.mode === "percent" ? String(row.amount) : (row.amount / 100).toFixed(2)}
            onChange={(event) => {
              const value = Number(event.target.value.replace(/[$,%\s]/g, ""));
              if (Number.isFinite(value) && value >= 0) update(index, { amount: row.mode === "percent" ? Math.min(100, value) : Math.round(value * 100) });
            }} />
          <Dropdown aria-label={`Applies to for ${row.label || `row ${index + 1}`}`} value={row.appliesTo === "all" ? "all" : row.appliesTo.join(",")}
            onChange={(event) => update(index, { appliesTo: event.target.value === "all" ? "all" : event.target.value.split(",") as Adjustment["appliesTo"] })}>
            <option value="all">All Sections</option>
            <option value="catering_quote,drinks,staffing">Food, Drinks and Staffing</option>
            {pricedSections.map((section) => <option key={section} value={section}>{`${pricedSectionLabels[section]} Only`}</option>)}
            {row.appliesTo !== "all" && row.appliesTo.length > 1 && row.appliesTo.join(",") !== "catering_quote,drinks,staffing" && (
              <option value={row.appliesTo.join(",")}>{row.appliesTo.map((section) => pricedSectionLabels[section]).join(", ")}</option>
            )}
          </Dropdown>
          <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${row.label || `row ${index + 1}`}`} onClick={() => onChange(rows.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden /></Button>
        </div>
      ))}
      <Button variant="ghost" disabled={rows.length >= 20} onClick={() => onChange([...rows, { id: newId("adjustment"), label: "New Fee", type: "fee", mode: "percent", amount: 0, appliesTo: "all" }])}>
        <Plus size={14} aria-hidden /><T id="templates.settings.add-adjustment">Add Fee, Discount or Tax</T>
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
  // The colors of a BEO printed in color.
  const inColor = style.colors;
  const band = (key: keyof TemplateColors, label: string) => inColor && (
    <input aria-label={label} type="color" value={inColor[key]} onChange={(event) => onChange({ ...style, colors: { ...inColor, [key]: event.target.value } })} />
  );
  const picture = (which: "logo" | "watermark") => {
    const current = style[which];
    return (
      <span className="template-picture">
        {current && pictureUrls[current.attachmentId] ? <img src={pictureUrls[current.attachmentId]} alt={which === "logo" ? "Logo" : "Watermark"} /> : null}
        <label className="btn btn-outline">
          <Upload size={14} aria-hidden />{busy === which ? <T id="templates.style.uploading">Uploading…</T> : <T id="templates.style.upload">Upload</T>}
          <input type="file" accept="image/png,image/jpeg" hidden aria-label={which === "logo" ? "Upload Logo" : "Upload Watermark"}
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(which, file); }} />
        </label>
        {current && <Button variant="ghost" onClick={() => onChange({ ...style, [which]: null })}><T id="templates.style.remove">Remove</T></Button>}
      </span>
    );
  };
  // The Style tab's settings, no longer folded under the blocks.
  return (
    <div className="template-style">
      <Labelled label={<T id="templates.style.body-font">Body Font</T>}>{font("bodyFont", "Body Font")}</Labelled>
      <Labelled label={<T id="templates.style.heading-font">Heading Font</T>}>{font("headingFont", "Heading Font")}</Labelled>
      {/* How the Catering quote prints its menu (proposals). */}
      {documentType === "proposal" && (
        <Labelled label={<T id="templates.style.menu-layout">Menu Layout</T>}>
          <Dropdown aria-label="Menu Layout" value={style.menuLayout ?? "grouped"} onChange={(event) => onChange({ ...style, menuLayout: event.target.value as TemplateStyle["menuLayout"] })}>
            {menuLayouts.map((one) => <option key={one} value={one}>{menuLayoutLabels[one]}</option>)}
          </Dropdown>
        </Labelled>
      )}
      <Labelled label={<T id="templates.style.accent">Text and Heading Colour</T>}>{colour("accent", "Text and Heading Colour")}</Labelled>
      {inColor ? (
        <>
          <Labelled label={<T id="templates.style.band">Header Band and Pull List Sections</T>}>{band("header", "Header Band Colour")}</Labelled>
          <Labelled label={<T id="templates.style.headings">Section Headings</T>}>{band("heading", "Section Heading Colour")}</Labelled>
          <Labelled label={<T id="templates.style.tint">Table Heads and Tags</T>}>{band("tint", "Table Head and Tag Colour")}</Labelled>
          <Labelled label={<T id="templates.style.alert">Open Positions and Allergies</T>}>{band("alert", "Open Position and Allergy Colour")}</Labelled>
          <Labelled label={<T id="templates.style.band-logo">Logo (in the Header Band)</T>}>{picture("logo")}</Labelled>
        </>
      ) : (
        <>
          <Labelled label={<T id="templates.style.highlight">Sub-Heading Highlight</T>}>{colour("highlight", "Sub-Heading Highlight")}</Labelled>
          <Labelled label={<T id="templates.style.category">Category Rows</T>}>{colour("categoryFill", "Category Row Colour")}</Labelled>
          <Labelled label={<T id="templates.style.total">Total Rows</T>}>{colour("totalFill", "Total Row Colour")}</Labelled>
          <Labelled label={<T id="templates.style.logo">Logo (Banner on Page 1)</T>}>{picture("logo")}</Labelled>
        </>
      )}
      <Labelled label={<T id="templates.style.watermark">Watermark (Every Page)</T>}>{picture("watermark")}</Labelled>
      <Labelled label={<T id="templates.style.opacity">Watermark Opacity (%)</T>}>
        <input aria-label="Watermark Opacity" type="number" min={2} max={100} value={Math.round(style.watermarkOpacity * 100)}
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
                <Plural id="templates.versions.used" count={version.usedBy} one="used by {count} proposal version" other="used by {count} proposal versions" />
              </small>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// The pictures of a template, once they are here.
function useTemplatePictures(pictureUrls: Record<string, string>) {
  const [pictures, setPictures] = useState<Map<string, DocImage> | null>(null);
  useEffect(() => {
    let live = true;
    void loadPictures(pictureUrls).then((loaded) => { if (live) setPictures(loaded); });
    return () => { live = false; };
  }, [pictureUrls]);
  return pictures;
}
// A BEO or a proposal template filled in for the invented event.
function sampleInput(template: DocumentTemplate, content: TemplateContent, pictures: ReadonlyMap<string, DocImage>): RenderInput {
  const version = { id: "00000000-0000-4000-8000-000000000000", templateId: template.id, number: template.liveVersion?.number ?? 1 };
  const picture = (one: TemplateStyle["logo"]) => (one ? pictures.get(one.attachmentId) ?? null : null);
  const own = { logo: picture(content.style.logo), watermark: picture(content.style.watermark), inserts: pictures };
  // The Your fields use the same invented person.
  const people = { salesperson: SAMPLE_SALESPERSON, you: SAMPLE_SALESPERSON };
  if (template.documentType === "beo") {
    const sample = sampleBeo({ ...version, content });
    return { ...sample, ...people, images: { ...sample.images, ...own } };
  }
  return { template: { content }, document: sampleDocument(version), values: SAMPLE_EVENT_VALUES, title: SAMPLE_EVENT_VALUES.eventTitle, guestCount: 45, ...people, images: { ...own, photos: new Map() } };
}
const NotDrawn = () => <p className="muted template-preview-problems"><T id="templates.preview.problems">The preview shows again once the problems above are fixed.</T></p>;

function SamplePreview({ template, content, pictureUrls }: { template: DocumentTemplate; content: TemplateContent; pictureUrls: Record<string, string> }) {
  const pictures = useTemplatePictures(pictureUrls);
  // undefined: the draft has problems (listed above the builder) and can't be drawn.
  const model = useMemo(() => {
    if (!pictures) return null;
    const checked = templateContentSchema.safeParse(content);
    if (!checked.success) return undefined;
    return template.documentType === "invoice" ? buildInvoiceModel(sampleInvoice(checked.data)) : buildProposalModel(sampleInput(template, checked.data, pictures));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the parts of the template the sample is made from
  }, [pictures, content, template.id, template.documentType, template.liveVersion?.number]);
  if (model === undefined) return <NotDrawn />;
  return <DocumentPreview model={model} />;
}

// The Layout tab: the same controls a document has, for how the documents made from
// this template start.
function TemplateLayout({ template, content, pictureUrls, editable, history, onChange, onPictures }: {
  template: DocumentTemplate; content: TemplateContent; pictureUrls: Record<string, string>; editable: boolean;
} & Pick<LayoutHost, "history" | "onChange" | "onPictures">) {
  const pictures = useTemplatePictures(pictureUrls);
  const input = useMemo(() => (pictures && templateContentSchema.safeParse(content).success ? sampleInput(template, content, pictures) : null), [pictures, content, template]);
  if (!pictures) return <LoadingSkeleton />;
  if (!input) return <NotDrawn />;
  return (
    <LayoutMode host={{
      input, of: "template", editable, history, onChange, onPictures, eventId: null,
      upload: async (file) => {
        const { id, urls } = await uploadAttachment(file, { recordType: "document", recordId: template.id, group: "template", caption: "Template image" });
        return { id, url: urls.display ?? urls.original ?? urls.thumb };
      },
    }} />
  );
}
