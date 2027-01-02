/* eslint complexity: ["error", 80] -- loading, saving, preview and the offered draft are states of one open document. */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useBlocker, useSearchParams } from "react-router-dom";
import { useNavigate } from "../../../app/use-navigate";
import { ArrowDown, ArrowLeft, ArrowUp, ImagePlus, Lock, Plus, Trash2 } from "lucide-react";
import {
  blockTitle,
  pricedSectionLabels,
  rich,
  type BlockOf,
  type TemplateBlock,
} from "../../../../shared/document-template";
import { proposalPath } from "../../../../shared/proposals";
import type { ProposalTemplateChoice } from "../../../../shared/document-template";
import type { ProposalVersion } from "../../../../shared/proposals";
import { formatCents, parseDollars } from "../../../../shared/proposal-pricing";
import { drinksTotalCents, estimatedBreakdown, rentalLineCents, staffingLineCents, withoutBlankCustomLines, type CustomSection, type DocumentPhoto, type ScheduleRow, type StructuredContext, type StructuredDocument } from "../../../../shared/structured-document";
import { formatBusinessDateTime } from "../../../../shared/time";
import { isInternalEventType, type FlowEvent } from "../../../../shared/core-records";
import { useCancelEditing } from "../../../app/cancel-editing";
import { T, useCopy } from "../../../app/copy";
import { queryClient } from "../../../app/queryClient";
import { useResource } from "../../../app/useResource";
import { Button, ConfirmationDialog, ErrorText, LoadingSkeleton } from "../../../components/shared";
import { Dialog } from "../../../components/shared/dialog";
import { TimeInput } from "../../../components/shared/time-input";
import { isStale } from "../../../components/stale-reload";
import { usePhone } from "../../../components/shared/use-phone";
import { Dropdown } from "../../../components/ui/Dropdown";
import { allPages, eventsApi, venuesApi } from "../../../services/core";
import { attachmentsApi } from "../../../services/attachments";
import { leadsApi } from "../../../services/leads";
import { leadChangesOf, leadDraftOf } from "../lead-draft";
import { uploadPhoto } from "../../../services/photos";
import { proposalsApi, uploadProposalVersion } from "../../../services/proposals";
import { useUploadError } from "../../common/upload-error";
import { ListSelect } from "../../common/list-fields";
import { withVenue } from "../../common/record-boxes";
import { EventClientInput } from "../../events/event-client-input";
import { rebased } from "../../events/event-edit";
import { countOf, draftOf, type EventDraft } from "../../events/event-form";
import { DownloadMenu } from "../../documents/export/download-menu";
import { saveBlob } from "../../documents/export/download";
import { proposalFileName, type ExportFormat } from "../../documents/export/file-names";
import { changedDocument, keepingPlaces } from "../../documents/layout-mode/host";
import { useDocumentHistory } from "../../documents/layout-mode/history";
import { LayoutMode, ModeSwitch, useEditorMode } from "../../documents/layout-mode/layout-mode";
import { DocumentPreview } from "../../documents/render/document-preview";
import { breakdownLabels, buildProposalModel, renderValues } from "../../../../shared/proposal-model";
import { loadPictures, renderInputOf, structuredFiles } from "../../documents/render/structured-files";
import type { DocImage } from "../../../../shared/doc-model";
import { DOCX_TYPE } from "../../../../shared/proposals";
import { openPdfImport, PdfBeside, PdfImportNotice, PdfTotalNotice, withoutStalePdfTotal } from "./pdf-import";
import { withCustomSlot, type PdfConversion } from "./proposal-from-pdf";
import { BreakdownEditor, CateringEditor, FeesEditor, FoodSummary, Price, PriceLock, RentalsEditor, StaffingEditor } from "./priced-sections";
import { DrinksEditor, DrinksSummary } from "./drinks-section";
import { TeamEditor } from "./team-section";
import { RichField } from "./rich-field";
import { RichView } from "./rich-view";
import { clearStructuredDraft, readStructuredDraft, structuredDraftKey, writeStructuredDraft, type StructuredDraft } from "./structured-draft";
import {
  Chip, ColorKey, EditLockNotice, EditorCard, EditorToolbar, PhoneAdd, PhoneBar, PhoneChips, PhoneHeader, PhoneRow, RowSheet, SectionsRail, SheetActions, SheetField,
  useEditLock, useWiderThan, type ColorKeyEntry, type PhoneChip,
} from "./editor-chrome";
import { SectionFolds, useSectionError } from "./section-folds";
import "./structured-editor.css";

// The structured proposal editor. A proposal is generated from the
// event's fields and the default template (New from template); each data field
// is an input that saves to the event (PUT /api/events/:id, audited, which
// keeps other proposals in step); the client-facing wording stays locked
// (edited only in Company settings › Company › Templates); the salesperson adds one-off custom
// sections and photos. Save as new version renders the PDF and the Word file
// and uploads them with the document as a new, immutable version.
// One person edits at a time (the edit lock) and the work is kept on
// this device while it is typed.

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const move = <Item,>(list: Item[], index: number, by: number) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item);
  return next;
};
const eventDraftOf = (event: FlowEvent): EventDraft => draftOf(event);
// From this width the price summary cards sit in a rail on the
// right; narrower (1280 wide with the sidebar open), at the top of Catering
// quote and Drinks.
const SUMMARY_RAIL_MIN = 1060;

// New from template's question: which template to start from. The company
// default first, then the other company proposal templates, then the person's own.
function TemplatePicker({ choices, onPick, onClose }: { choices: ProposalTemplateChoice[]; onPick: (id: string) => void; onClose: () => void }) {
  const company = choices.filter((one) => one.group !== "mine");
  const mine = choices.filter((one) => one.group === "mine");
  const list = (rows: ProposalTemplateChoice[]) => (
    <ul className="template-picker-list">
      {rows.map((one) => (
        <li key={one.id}>
          <Button variant="outline" onClick={() => onPick(one.id)}>
            {one.name}
            {one.group === "default" && <small className="muted"> · <T id="structured-editor.pick-template.default">Default</T></small>}
          </Button>
        </li>
      ))}
    </ul>
  );
  return (
    <Dialog open size="md" onClose={onClose}
      title={<T id="structured-editor.pick-template.title">Start from which template?</T>}
      actions={<Button variant="outline" onClick={onClose}><T id="structured-editor.pick-template.cancel">Cancel</T></Button>}>
      <section aria-label="Company Templates">
        <h3 className="template-picker-heading"><T id="structured-editor.pick-template.company">Company Templates</T></h3>
        {list(company)}
      </section>
      {mine.length > 0 && (
        <section aria-label="My Templates">
          <h3 className="template-picker-heading"><T id="structured-editor.pick-template.mine">My Templates</T></h3>
          {list(mine)}
        </section>
      )}
    </Dialog>
  );
}

// `pdf` is the current version when it is a PDF: its text is read into a new
// document (pdf-import.tsx).
export function StructuredEditor({ proposalId, fresh, userId, pdf }: { proposalId: string; fresh: boolean; userId: string; pdf?: ProposalVersion }) {
  const navigate = useNavigate();
  const uploadError = useUploadError();
  const [context, setContext] = useState<StructuredContext | null>(null);
  const [document, setDocument] = useState<StructuredDocument | null>(null);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const [mode, setMode] = useEditorMode();
  const [offer, setOffer] = useState<StructuredDraft | null>(null);
  const [pictureUrls, setPictureUrls] = useState<Record<string, string>>({});
  const [pictures, setPictures] = useState<Map<string, DocImage>>(new Map());
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const wide = useWiderThan(frame, SUMMARY_RAIL_MIN);
  // At phone width the editor is one column (editor-chrome.tsx, Phone layout).
  const phone = usePhone();
  const dirtyRef = useRef(false);
  // What was read from the PDF (null: nothing), and the PDF beside the document.
  const [read, setRead] = useState<PdfConversion | null>(null);
  const [beside, setBeside] = useState(false);
  const pdfUrl = useRef(pdf?.pdf?.url);
  pdfUrl.current = pdf?.pdf?.url;
  const pdfId = pdf?.id ?? null;
  // A document no version holds yet: it can be saved as it is.
  const unsaved = fresh || pdfId !== null;
  const draftKeyOf = useCallback((versionId: string | null) => structuredDraftKey(userId, proposalId, fresh ? null : pdfId ?? versionId), [userId, proposalId, fresh, pdfId]);
  const key = draftKeyOf(context?.versionId ?? null);
  // New from template asks which template to start from when there is more
  // than one (?template= keeps the choice); with only the default it starts at once.
  const [params, setParams] = useSearchParams();
  const chosen = fresh ? params.get("template") : null;
  const [choices, setChoices] = useState<ProposalTemplateChoice[] | null>(null);
  const asking = fresh && !chosen && !!choices && choices.length > 1;
  // The template to start from: null for the default; undefined until known.
  const startFrom = !fresh ? null : chosen ?? (choices === null || asking ? undefined : null);
  useEffect(() => {
    if (!fresh || chosen) return;
    let live = true;
    // Without the list, start from the default as before.
    proposalsApi.structuredTemplates(proposalId).then((list) => { if (live) setChoices(list); }).catch(() => { if (live) setChoices([]); });
    return () => { live = false; };
  }, [fresh, chosen, proposalId]);
  const choose = (templateId: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    next.set("template", templateId);
    return next;
  }, { replace: true });

  // The document: the current structured version's, a fresh one, or the one
  // read from the PDF.
  useEffect(() => {
    if (startFrom === undefined) return;
    let live = true;
    const load = async () => {
      if (pdfId && pdfUrl.current) {
        const opened = await openPdfImport(proposalId, pdfUrl.current);
        if (!live) return opened.context;
        setRead(opened.read);
        setBeside(!opened.read);
        return opened.context;
      }
      return fresh ? proposalsApi.newStructured(proposalId, startFrom) : proposalsApi.structured(proposalId);
    };
    load()
      .then((loaded) => {
        if (!live) return;
        setContext({ ...loaded, template: withCustomSlot(loaded.template, loaded.document) });
        setDocument(loaded.document);
        setPictureUrls(loaded.pictures);
        // A draft kept on this device from another template isn't offered.
        const kept = readStructuredDraft(draftKeyOf(loaded.versionId));
        setOffer(kept && kept.document.templateId === loaded.document.templateId ? kept : null);
      })
      .catch((cause: Error) => { if (live) setError(cause.message); });
    return () => { live = false; };
  }, [proposalId, fresh, startFrom, pdfId, draftKeyOf]);

  useEffect(() => {
    let live = true;
    void loadPictures(pictureUrls).then((loaded) => { if (live) setPictures(loaded); });
    return () => { live = false; };
  }, [pictureUrls]);

  // One editor at a time: the lock.
  const { lock, mine, takeOver } = useEditLock(
    (takeOver) => proposalsApi.editLock(proposalId, takeOver),
    () => proposalsApi.releaseEditLock(proposalId),
  );

  // Leaving with unsaved changes warns; the work stays on this device.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirtyRef.current && currentLocation.pathname !== nextLocation.pathname);

  const editable = mine && !!document && !saving;
  // Escape: from the preview back to the editor, from the editor to the proposal.
  useCancelEditing(editable ? () => (preview ? setPreview(false) : navigate(proposalPath(proposalId))) : null);
  const history = useDocumentHistory(document, (next) => {
    setDocument(next);
    dirtyRef.current = true;
    setDirty(true);
    writeStructuredDraft(key, next);
  });
  const change = (changed: StructuredDocument, step = "content") => history.change(document ? keepingPlaces(document, withoutStalePdfTotal(changed, document)) : changed, step);
  // The event's values after a field was saved to the event.
  const refreshValues = useCallback(async () => {
    const latest = context?.versionId && !fresh ? await proposalsApi.structured(proposalId) : await proposalsApi.newStructured(proposalId, startFrom);
    setContext((current) => current && { ...current, values: latest.values, guestCount: latest.guestCount, salesperson: latest.salesperson, you: latest.you, eventTitle: latest.eventTitle });
  }, [context?.versionId, fresh, proposalId, startFrom]);

  const input = useMemo(() => (context && document ? renderInputOf(context, { ...document, values: context.values }, pictures) : null), [context, document, pictures]);
  const model = useMemo(() => (preview && input ? buildProposalModel(input) : null), [preview, input]);

  const exportFile = async (format: ExportFormat) => {
    if (!input || !context) return;
    const { docx, pdf } = await structuredFiles(input);
    const fileName = proposalFileName(context.eventTitle, context.versionNumber, format);
    saveBlob(format === "docx" ? docx : pdf, fileName);
  };

  const save = async () => {
    if (!input || !context || !document) return;
    setSaving(true);
    setError("");
    try {
      // A custom section line with no name and no amount is dropped.
      const saved = withoutBlankCustomLines({ ...document, values: context.values });
      const { docx, pdf } = await structuredFiles({ ...input, document: saved });
      const name = proposalFileName(context.eventTitle, null, "docx").replace(/\.docx$/, "");
      await uploadProposalVersion(proposalId, [
        new File([docx], `${name}.docx`, { type: DOCX_TYPE }),
        new File([pdf], `${name}.pdf`, { type: "application/pdf" }),
      ], saved);
      clearStructuredDraft(key);
      dirtyRef.current = false;
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ["proposal", proposalId] });
      navigate(proposalPath(proposalId));
    } catch (cause) {
      setError(uploadError(cause));
    } finally {
      setSaving(false);
    }
  };

  if (error && !context) return <ErrorText message={error} />;
  if (asking) return <TemplatePicker choices={choices} onPick={choose} onClose={() => navigate(proposalPath(proposalId))} />;
  if (!context || !document) return <LoadingSkeleton />;

  if (preview && phone)
    // The whole screen, with a back arrow; Download lives here.
    return (
      <div className="structured-preview structured-preview--phone">
        <div className="structured-preview-bar">
          <Button variant="ghost" size="icon" aria-label="Back to Editor" onClick={() => setPreview(false)}><ArrowLeft size={18} aria-hidden /></Button>
          <strong className="structured-preview-title"><T id="structured-editor.head.preview">Client Preview</T></strong>
          <span className="structured-preview-actions">
            <DownloadMenu label={`${context.proposalTitle} Draft`} onDownload={exportFile} />
          </span>
        </div>
        <DocumentPreview model={model} />
      </div>
    );
  if (preview)
    return (
      <div className="structured-preview">
        <div className="structured-preview-bar">
          <Button variant="outline" onClick={() => setPreview(false)}><ArrowLeft size={14} aria-hidden /><T id="structured-editor.preview.back">Back to Editor</T></Button>
          <span className="muted"><T id="structured-editor.preview.note">Client preview: exactly what the PDF contains.</T></span>
        </div>
        <DocumentPreview model={model} />
      </div>
    );

  const blocks = context.template.content.blocks;
  const custom = blocks.find((block) => block.kind === "custom");
  const priced = (section: string) => blocks.some((block) => block.kind === "priced" && block.section === section);
  const summaries = { food: priced("catering_quote"), drinks: priced("drinks") };
  const rail = wide && !phone && !beside && (summaries.food || summaries.drinks);
  // Someone else has it open: the values read as plain text.
  const readOnly = lock.status === "held" || lock.status === "lost" || lock.status === "refused";
  const breakdown = blocks.find((block): block is BlockOf<"breakdown"> => block.kind === "breakdown");
  const total = estimatedBreakdown(document, document.adjustments ?? breakdown?.adjustments ?? [], breakdownLabels, context.guestCount).totalCents;
  const notices = (
    <>
      {pdf?.pdf && <PdfImportNotice fileName={pdf.pdf.fileName} read={read} beside={beside} onBeside={setBeside} />}
      {document.pdfTotalCents !== null && document.pdfTotalCents !== total && (
        <PdfTotalNotice pdfCents={document.pdfTotalCents} cents={total} editable={editable} onDismiss={() => change({ ...document, pdfTotalCents: null })} />
      )}
      <EditLockNotice lock={lock} onTakeOver={takeOver}
        held={(values) => <T id="proposal-editor.lock.held" values={values}>{"{name} is editing this proposal (since {since}). You're viewing it read-only."}</T>}
        lost={(values) => <T id="proposal-editor.lock.lost" values={values}>{"{name} took over editing. Your changes are kept on this device; you can't save them here now."}</T>} />
      {offer && editable && (
        <div role="status" className="doc-editor-draft">
          <T id="proposal-editor.draft.offer" values={{ at: formatBusinessDateTime(new Date(offer.savedAt)) }}>{"You have unsaved changes from {at} on this device."}</T>{" "}
          <Button onClick={() => { change(offer.document); setOffer(null); }}><T id="proposal-editor.draft.restore">Restore Them</T></Button>
          <Button variant="ghost" onClick={() => { clearStructuredDraft(key); setOffer(null); }}><T id="proposal-editor.draft.discard">Discard</T></Button>
        </div>
      )}
      <ErrorText message={error} />
    </>
  );
  const leave = (
    <ConfirmationDialog open={blocker.state === "blocked"} onClose={() => blocker.reset?.()}
      title={<T id="proposal-editor.leave.title">Leave without saving?</T>}
      confirmLabel={<T id="proposal-editor.leave.confirm">Leave</T>}
      onConfirm={() => blocker.proceed?.()}>
      <T id="proposal-editor.leave.body">Your changes aren't a new version yet. They stay on this device and are offered when you edit this proposal again.</T>
    </ConfirmationDialog>
  );
  const blockEditors = blocks.map((block) => (
    <BlockEditor key={block.id} block={block} context={context} document={document} editable={editable}
      onChange={change} onError={setError} onEventSaved={refreshValues}
      pictureUrls={pictureUrls} onPictures={(more) => setPictureUrls((current) => ({ ...current, ...more }))}
      customAllowed={Boolean(custom)} summaryInline={!rail && !phone}
      fromPdf={Boolean(read?.blocks.has(block.id))} />
  ));
  // Where the document comes from: the phone's header and the desktop's crumbs.
  const made = pdfId ? <T id="structured-editor.head.imported">Imported from a PDF</T> : <T id="structured-editor.head.new">New from template</T>;
  const original = beside && pdf && <PdfBeside version={pdf} />;
  const chips = proposalChips(blocks, document.customSections);
  const modeSwitch = <ModeSwitch mode={mode} onChange={setMode} />;
  const pages = mode === "layout" && input && (
    <LayoutMode host={{
      input, of: "document", editable, history: history.controls, eventId: context.eventId,
      onChange: (made, step) => { if (history.now.current) history.change(changedDocument(history.now.current, made), step); },
      upload: async (file) => { const { id, urls } = await uploadPhoto(file, { area: "marketing", eventId: context.eventId ?? undefined, label: "" }); return { id, url: urls.display ?? urls.thumb }; },
      onPictures: (more) => setPictureUrls((current) => ({ ...current, ...more })),
      footer: custom && (
        <Button variant="ghost" className="structured-rail-add" disabled={!editable || document.customSections.length >= 30}
          onClick={() => change({ ...document, customSections: [...document.customSections, blankCustomSection()] })}>
          <Plus size={14} aria-hidden /><T id="structured-editor.custom.add">Add Custom Section</T>
        </Button>
      ),
    }} />
  );
  if (phone)
    return (
      <div ref={setFrame} className={`structured-editor structured-editor--phone${readOnly ? " is-read-only" : ""}`}>
        <PhoneHeader label={<T id="structured-editor.phone.label">Proposal · Editing</T>} title={context.proposalTitle}>
          <span>
            {context.versionNumber && !fresh
              ? <T id="structured-editor.phone.from-version" values={{ number: context.versionNumber }}>{"From version {number}"}</T>
              : made}
          </span>
          {dirty && <Chip tone="warning"><T id="structured-editor.phone.unsaved">Unsaved Changes</T></Chip>}
        </PhoneHeader>
        {notices}
        {original}
        {modeSwitch}
        {pages || (
          <SectionFolds page="proposals.structured" sections={blocks.map((block) => `block-${block.id}`)} chips={chips}>
            <PhoneChips chips={chips} />
            <div className="structured-editor-blocks">{blockEditors}</div>
          </SectionFolds>
        )}
        <PhoneBar start={<><T id="structured-editor.phone.estimated-total">Estimated Total</T><strong aria-label="Estimated Total">{formatCents(total)}</strong></>}>
          <Button variant="outline" onClick={() => setPreview(true)}><T id="structured-editor.phone.preview">Preview</T></Button>
          <Button shortcut="save" disabled={!editable || (!dirty && !unsaved)} onClick={() => void save()}>
            {saving ? <T id="structured-editor.head.saving">Saving…</T> : <T id="structured-editor.phone.save">Save Version</T>}
          </Button>
        </PhoneBar>
        {leave}
      </div>
    );
  return (
    <div ref={setFrame} className={`structured-editor${readOnly ? " is-read-only" : ""}`}>
      <EditorToolbar
        crumbs={
          <nav aria-label="Proposal and Version" className="muted structured-editor-crumbs">
            {/* record-link-ok: the editor's breadcrumb back to its proposal */}
            <Link to={proposalPath(proposalId)}>{context.proposalTitle}</Link>{" › "}
            {context.versionNumber && !fresh
              ? <T id="structured-editor.head.version" values={{ number: context.versionNumber }}>{"Version {number}"}</T>
              : made}
          </nav>
        }
        view={modeSwitch}
        state={dirty ? <T id="structured-editor.head.unsaved">Draft · unsaved changes</T> : <T id="structured-editor.head.saved">No unsaved changes</T>}
        actions={
          <>
            <Button variant="outline" onClick={() => setPreview(true)}><T id="structured-editor.head.preview">Client Preview</T></Button>
            <DownloadMenu label={`${context.proposalTitle} Draft`} onDownload={exportFile} />
            <Button shortcut="save" disabled={!editable || (!dirty && !unsaved)} onClick={() => void save()}>
              {saving ? <T id="structured-editor.head.saving">Saving…</T> : <T id="structured-editor.head.save">Save As New Version</T>}
            </Button>
          </>
        }
      />
      {notices}
      {pages || <>
        <ColorKey entries={proposalKey} />
        <div className={`structured-editor-body${rail ? " has-summary-rail" : ""}${original ? " has-pdf" : ""}`}>
          <SectionsRail
            items={blocks.map((block) => ({ id: block.id, href: `#block-${block.id}`, label: blockTitle(block), kind: block.kind, custom: block.kind === "custom" }))}
            sections={document.customSections} editable={editable}
            onSections={(customSections) => change({ ...document, customSections })} />
          <div className="structured-editor-blocks">{blockEditors}</div>
          {rail && (
            <div className="structured-summary-rail">
              {summaries.food && <FoodSummary context={context} document={document} />}
              {summaries.drinks && <DrinksSummary document={document} />}
            </div>
          )}
          {original}
        </div>
      </>}
      {leave}
    </div>
  );
}

// The phone's section chips: Details, Team, Catering, Drinks,
// Staffing, Rentals, and each custom section by its name, in the template's order.
const chipLabels: Partial<Record<string, ReactNode>> = {
  team: <T id="structured-editor.chips.team">Team</T>,
  catering_quote: <T id="structured-editor.chips.catering">Catering</T>,
  drinks: <T id="structured-editor.chips.drinks">Drinks</T>,
  staffing: <T id="structured-editor.chips.staffing">Staffing</T>,
  rentals: <T id="structured-editor.chips.rentals">Rentals</T>,
};
export function proposalChips(blocks: TemplateBlock[], sections: CustomSection[]): PhoneChip[] {
  let details = false;
  return blocks.flatMap((block): PhoneChip[] => {
    const id = `block-${block.id}`;
    switch (block.kind) {
      case "fields": {
        const first = !details;
        details = true;
        return [{ id, label: first ? <T id="structured-editor.chips.details">Details</T> : blockTitle(block) }];
      }
      case "team": return [{ id, label: chipLabels.team }];
      case "priced": return chipLabels[block.section] ? [{ id, label: chipLabels[block.section] }] : [];
      case "custom": return sections.map((section) => ({ id: `custom-${section.id}`, label: section.title || <T id="structured-editor.rail.untitled">Untitled Section</T> }));
      case "breakdown":
      case "event":
      case "locked":
      case "page_break":
      case "photos":
      default: return [];
    }
  });
}

const proposalKey: ColorKeyEntry[] = [
  { kind: "locked", label: <T id="structured-editor.key.locked">Locked Client Text</T> },
  { kind: "fields", label: <T id="structured-editor.key.field">Field</T> },
  { kind: "priced", label: <T id="structured-editor.key.priced">Priced Section</T> },
  { kind: "custom", label: <T id="structured-editor.key.custom">Custom Section</T> },
  { kind: "photos", label: <T id="structured-editor.key.photos">Photos</T> },
];

export type BlockProps = {
  block: TemplateBlock;
  context: StructuredContext;
  document: StructuredDocument;
  editable: boolean;
  onChange: (document: StructuredDocument) => void;
  onError: (message: string) => void;
  onEventSaved: () => Promise<void>;
  pictureUrls: Record<string, string>;
  onPictures: (urls: Record<string, string>) => void;
  customAllowed: boolean;
  // The price summary cards sit at the top of Catering quote and
  // Drinks (no room for the rail beside the sections).
  summaryInline?: boolean;
  // The section took something from the imported PDF.
  fromPdf?: boolean;
  // An option of the proposal (features/sales/options) is open: its guests are its
  // own, and it has only the priced lines of the custom sections.
  option?: boolean;
};

// Each section is a soft card with its kind as a bar on the left
// edge; its state chips (Prices locked, Locked client text) and totals sit at
// the top right.
export function BlockEditor(given: BlockProps) {
  const { block, context, document } = given;
  const props = { ...given, onError: useSectionError(`block-${block.id}`, given.onError) };
  // Prices sit behind a lock per section, locked each time the editor opens.
  const [locked, setLocked] = useState(true);
  // On a phone a section's total is a row at its end instead.
  const phone = usePhone();
  const lockedHint = useCopy("structured-editor.locked.hint", "Locked client text: edited only in Company Settings › Company › Templates.");
  const syncedHint = useCopy("structured-editor.fields.synced", "These are the event's own details: a change here saves to the event.");
  const optionalHint = useCopy("structured-editor.priced.optional", "Optional: printed only when it has lines.");
  const title = blockTitle(block);
  const readFromPdf = props.fromPdf && <Chip tone="neutral"><T id="structured-editor.pdf.section">Read From the PDF</T></Chip>;
  const card = (children: ReactNode, aside?: ReactNode) => (
    <EditorCard id={`block-${block.id}`} kind={block.kind} label={title} title={title} aside={readFromPdf || aside ? <>{readFromPdf}{aside}</> : undefined}>{children}</EditorCard>
  );
  switch (block.kind) {
    case "locked":
      return card(
        <RichView doc={block.content} values={renderValues(context)} pictures={props.pictureUrls} />,
        <Chip kind="locked" icon={<Lock size={11} aria-hidden />} title={lockedHint}><T id="structured-editor.key.locked">Locked Client Text</T></Chip>,
      );
    case "fields":
      return card(
        <FieldsEditor {...props} block={block} />,
        block.fields.length > 0 && <Chip kind="fields" title={syncedHint}><T id="structured-editor.fields.saves">Saves to the Event</T></Chip>,
      );
    case "priced": {
      const priced = { ...props, locked };
      const total = (label: string, cents: number, words?: ReactNode) => (
        <span className="doc-card-total">{words && <small className="muted">{words} </small>}<strong aria-label={label}>{formatCents(cents)}</strong></span>
      );
      return card(
        // Each priced section's own editor.
        block.section === "catering_quote" ? <CateringEditor {...priced} />
          : block.section === "staffing" ? <StaffingEditor {...priced} />
            : block.section === "rentals" ? <RentalsEditor {...priced} />
              : block.section === "fees" ? <FeesEditor {...priced} />
                : <DrinksEditor {...priced} />,
        <>
          {block.optional && <Chip tone="neutral" title={optionalHint}><T id="structured-editor.priced.optional-chip">Optional</T></Chip>}
          {!phone && block.section === "drinks" && total("Drinks Total", drinksTotalCents(document.drinks))}
          {!phone && block.section === "staffing" && total("Staffing Total", document.staffing.reduce((sum, line) => sum + staffingLineCents(line), 0),
            <T id="structured-editor.staffing.section-total">Staffing Total</T>)}
          {!phone && block.section === "rentals" && total("Rentals Total", document.rentals.reduce((sum, line) => sum + rentalLineCents(line), 0),
            <T id="structured-editor.rentals.section-total">Rentals Total</T>)}
          <PriceLock locked={locked} onToggle={() => setLocked(!locked)} section={pricedSectionLabels[block.section]} />
        </>,
      );
    }
    case "team":
      return card(<TeamEditor {...props} />, <span className="doc-card-hint"><T id="structured-editor.team.hint">Titles and bios come from each person's profile.</T></span>);
    case "breakdown":
      return card(
        <>
          <p className="doc-card-hint"><T id="structured-editor.breakdown.hint">Worked out from the priced sections, custom sections' priced lines, and the template's fees, discounts and taxes.</T></p>
          <BreakdownEditor {...props} block={block} />
        </>,
      );
    case "custom":
      return card(<CustomSections {...props} linesOnly={props.option} />);
    case "photos":
      return card(<PhotosEditor {...props} block={block} />);
    case "page_break":
      return <hr id={`block-${block.id}`} className="structured-page-break" aria-label="Page Break" />;
    // Only a BEO template places these.
    case "event":
      return null;
  }
}

// --- Fields ------------------------------------------------------------

// `of` says whose fields these are: a proposal's are its lead's, a BEO's its
// event's.
export function FieldsEditor({ block, context, document, editable, onChange, onError, onEventSaved, of = "lead" }: BlockProps & { block: BlockOf<"fields">; of?: "lead" | "event" }) {
  const phone = usePhone();
  const leadId = of === "lead" ? context.leadId : null;
  const eventId = of === "event" ? context.eventId : null;
  const event = useResource(["event", eventId], () => eventsApi.get(eventId ?? ""), { enabled: Boolean(eventId) });
  const lead = useResource(["lead", leadId], () => leadsApi.get(leadId ?? ""), { enabled: Boolean(leadId) });
  const venues = useResource(["venues", "all"], () => allPages((cursor) => venuesApi.list({}, cursor)), { reference: true });
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const saved = useRef<string>("");
  const loaded = leadId ? lead.data && leadDraftOf(lead.data) : event.data && eventDraftOf(event.data);
  // The record as it is now, also when it changes elsewhere while nothing is typed here.
  const latest = loaded ? JSON.stringify(loaded) : "";
  if (loaded && (!draft || (latest !== saved.current && !saving && JSON.stringify(draft) === saved.current))) {
    saved.current = latest;
    setDraft(loaded);
  }
  // Writes the lead or the event when the draft differs from what was saved: only
  // what was typed, so a value changed elsewhere meanwhile stays.
  const commit = async (next: EventDraft) => {
    if (!loaded || JSON.stringify(next) === saved.current) return;
    if (leadId ? !next.title.trim() : !next.title.trim() || !next.date || !next.startTime)
      return onError(leadId ? "The event's name is required." : "The event's name, date and start time are required.");
    const base = JSON.parse(saved.current) as EventDraft;
    const changes = leadId ? leadChangesOf(base, next) : null;
    if (leadId && !changes) return;
    setSaving(true);
    try {
      let made: EventDraft;
      if (leadId && changes) {
        const updated = await leadsApi.update(leadId, changes);
        lead.replace(updated);
        made = leadDraftOf(updated);
        void queryClient.invalidateQueries({ queryKey: ["lead", leadId] });
      } else if (event.data) {
        const current = eventDraftOf(event.data);
        const typed = rebased(next, base, current);
        // The value changed here was changed elsewhere too: show the current one.
        if (!typed) {
          saved.current = JSON.stringify(current);
          setDraft(current);
          onError("This event changed since you opened it, so your change wasn't saved. The details now show the current version: make your change again.");
          return;
        }
        const updated = await eventsApi.update(eventId ?? "", {
          ...typed,
          clientId: typed.clientId || null,
          guestCount: countOf(typed.guestCount),
          servingsCount: countOf(typed.servingsCount),
          updatedAt: event.data.updatedAt,
        });
        event.replace(updated);
        made = eventDraftOf(updated);
        void queryClient.invalidateQueries({ queryKey: ["event", eventId] });
      } else return;
      saved.current = JSON.stringify(made);
      setDraft(made);
      onError("");
      await onEventSaved();
    } catch (cause) {
      onError((cause as Error).message);
      // The value changed here was changed elsewhere too: show the current one.
      if (leadId && isStale(cause)) {
        const current = await leadsApi.get(leadId).catch(() => null);
        if (current) {
          lead.replace(current);
          saved.current = JSON.stringify(leadDraftOf(current));
          setDraft(leadDraftOf(current));
          onError("This lead changed since you opened it, so your change wasn't saved. The details now show the current version: make your change again.");
        }
      }
    } finally {
      setSaving(false);
    }
  };
  const set = (change: Partial<EventDraft>, now = false) => {
    if (!draft) return;
    const next = { ...draft, ...change };
    setDraft(next);
    if (now) void commit(next);
  };
  const blur = () => { if (draft) void commit(draft); };
  const disabled = !editable || saving || !draft;

  const fieldFor = (key: BlockOf<"fields">["fields"][number]): ReactNode => {
    if (!draft) return null;
    switch (key) {
      case "clientName":
        return <EventClientInput clientId={draft.clientId} pocContactId={draft.pocContactId ?? null} onChange={(picked) => set(picked, true)} />;
      case "phone": case "email": case "budget":
        return <span className="structured-field-readonly">{context.values[key] || "—"} <small className="muted"><T id="structured-editor.fields.from-contact">From the record's contact</T></small></span>;
      case "location":
        return (
          <span className="info-item-inputs">
            <Dropdown aria-label="Venue" value={draft.venueId ?? ""} disabled={disabled} onChange={(change) => {
              // Its address comes along, as on the lead's and the event's page.
              const picked = withVenue({ venueId: draft.venueId ?? "", address: draft.address ?? "" }, change.target.value, venues.data ?? []);
              set({ venueId: picked.venueId || null, address: picked.address }, true);
            }}>
              <option value="">No venue (use the address)</option>
              {(venues.data ?? []).map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}
            </Dropdown>
            <input aria-label="Address" value={draft.address ?? ""} maxLength={500} disabled={disabled} onChange={(change) => set({ address: change.target.value })} onBlur={blur} />
          </span>
        );
      case "guestCount":
        return <input aria-label="# of Guests" type="number" min={0} value={draft.guestCount} disabled={disabled} onChange={(change) => set({ guestCount: change.target.value })} onBlur={blur} />;
      case "date":
        return <input aria-label="Date" type="date" value={draft.date} disabled={disabled} onChange={(change) => set({ date: change.target.value })} onBlur={blur} />;
      case "duration": case "time":
        return (
          <span className="info-item-inputs">
            <TimeInput aria-label="Start Time" value={draft.startTime} disabled={disabled} saving={saving} onChange={(change) => set({ startTime: change.target.value })} onBlur={blur} />
            <TimeInput aria-label="End Time" value={draft.endTime ?? ""} disabled={disabled} saving={saving} onChange={(change) => set({ endTime: change.target.value || null })} onBlur={blur} />
          </span>
        );
      case "eventTitle":
        return <input aria-label="Event Title" value={draft.title} maxLength={200} disabled={disabled} onChange={(change) => set({ title: change.target.value })} onBlur={blur} />;
      case "eventType":
        return <ListSelect label="Event Type" list="event_type" leaveOut={isInternalEventType} value={draft.eventType ?? ""} onChange={(value) => set({ eventType: value }, true)} />;
    }
  };

  const labels: Record<BlockOf<"fields">["fields"][number], ReactNode> = {
    clientName: <T id="structured-editor.fields.client">Client</T>,
    phone: <T id="structured-editor.fields.phone">Phone</T>,
    email: <T id="structured-editor.fields.email">Email</T>,
    location: <T id="structured-editor.fields.location">Location</T>,
    guestCount: <T id="structured-editor.fields.guests"># of Guests</T>,
    date: <T id="structured-editor.fields.date">Date</T>,
    duration: <T id="structured-editor.fields.duration">Duration</T>,
    eventTitle: <T id="structured-editor.fields.event-title">Event Title</T>,
    eventType: <T id="structured-editor.fields.event-type">Event Type</T>,
    time: <T id="structured-editor.fields.time">Time</T>,
    budget: <T id="structured-editor.fields.budget">Budget</T>,
  };
  // Two columns when there is room; the client, place and times
  // take the whole row.
  const wide = new Set<string>(["clientName", "location", "duration", "time"]);
  return (
    <>
      {block.fields.length > 0 && (
        <>
          {!draft && <LoadingSkeleton compact />}
          {draft && (
            <dl className="structured-fields">
              {block.fields.map((key) => (phone && (key === "time" || key === "duration")
                // On a phone the start and end times are a row each.
                ? (
                  <Fragment key={key}>
                    <div className="structured-field">
                      <dt><T id="structured-editor.fields.starts">Starts</T></dt>
                      <dd><TimeInput aria-label="Start Time" value={draft.startTime} disabled={disabled} saving={saving} onChange={(change) => set({ startTime: change.target.value })} onBlur={blur} /></dd>
                    </div>
                    <div className="structured-field">
                      <dt><T id="structured-editor.fields.ends">Ends</T></dt>
                      <dd><TimeInput aria-label="End Time" value={draft.endTime ?? ""} disabled={disabled} saving={saving} onChange={(change) => set({ endTime: change.target.value || null })} onBlur={blur} /></dd>
                    </div>
                  </Fragment>
                )
                : (
                  <div key={key} className={`structured-field${wide.has(key) ? " structured-field--wide" : ""}`}>
                    <dt>{labels[key]}</dt>
                    <dd>{fieldFor(key)}</dd>
                  </div>
                )))}
            </dl>
          )}
          <small className="muted structured-fields-saving" role="status">{saving && <T id="structured-editor.fields.saving">Saving to the event…</T>}</small>
        </>
      )}
      {block.schedule && !document.beo && <ScheduleEditor rows={document.schedule} editable={editable} onChange={(schedule) => onChange({ ...document, schedule })} />}
    </>
  );
}

function ScheduleEditor({ rows, editable, onChange }: { rows: ScheduleRow[]; editable: boolean; onChange: (rows: ScheduleRow[]) => void }) {
  const timePlaceholder = useCopy("structured-editor.schedule.time.placeholder", "7pm-8pm");
  const update = (index: number, change: Partial<ScheduleRow>) => onChange(rows.map((row, at) => (at === index ? { ...row, ...change } : row)));
  return (
    <div className="structured-schedule">
      <h4 className="doc-label"><T id="structured-editor.schedule.title">Schedule</T></h4>
      {rows.length === 0 && <p className="doc-card-hint"><T id="structured-editor.schedule.none">No schedule rows yet.</T></p>}
      {rows.map((row, index) => (
        <div key={row.id} className="structured-schedule-row">
          <input aria-label={`Time for Schedule Row ${index + 1}`} placeholder={timePlaceholder} data-copy-id="structured-editor.schedule.time.placeholder" value={row.time} maxLength={60} disabled={!editable} onChange={(event) => update(index, { time: event.target.value })} />
          <input aria-label={`Description for Schedule Row ${index + 1}`} value={row.description} maxLength={500} disabled={!editable} onChange={(event) => update(index, { description: event.target.value })} />
          <Button variant="ghost" size="icon" aria-label={`Move Schedule Row ${index + 1} Up`} disabled={!editable || index === 0} onClick={() => onChange(move(rows, index, -1))}><ArrowUp size={14} aria-hidden /></Button>
          <Button variant="ghost" size="icon" aria-label={`Move Schedule Row ${index + 1} Down`} disabled={!editable || index === rows.length - 1} onClick={() => onChange(move(rows, index, 1))}><ArrowDown size={14} aria-hidden /></Button>
          <Button variant="destructive-ghost" size="icon" aria-label={`Remove Schedule Row ${index + 1}`} disabled={!editable} onClick={() => onChange(rows.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden /></Button>
        </div>
      ))}
      <Button variant="outline" disabled={!editable || rows.length >= 50} onClick={() => onChange([...rows, { id: newId("row"), time: "", description: "" }])}>
        <Plus size={14} aria-hidden /><T id="structured-editor.schedule.add">Add Schedule Row</T>
      </Button>
    </div>
  );
}

// --- Custom sections -----------------------------------------------------------

export const blankCustomSection = (): CustomSection => ({ id: newId("custom"), title: "New Section", content: rich.doc(rich.p("")), lines: [] });

// A BEO's custom sections have no priced lines (`priced` false).
// `mark` is shown beside a section's title (the BEO says which don't print).
// `linesOnly` leaves a section's text out, and a section that is only text stays.
export function CustomSections({ context, document, editable, onChange, pictureUrls, priced = true, linesOnly = false, mark }: Pick<BlockProps, "context" | "document" | "editable" | "onChange" | "pictureUrls"> & {
  priced?: boolean;
  linesOnly?: boolean;
  mark?: (section: CustomSection) => ReactNode;
}) {
  // On a phone the text shows as text until tapped, and the priced
  // lines are rows that open a sheet.
  const phone = usePhone();
  const sections = document.customSections;
  const text = { style: context.template.content.style, pictures: pictureUrls };
  const update = (index: number, change: Partial<CustomSection>) =>
    onChange({ ...document, customSections: sections.map((section, at) => (at === index ? { ...section, ...change } : section)) });
  return (
    <div className="structured-custom-list">
      {sections.map((section, index) => (
        <article key={section.id} id={`custom-${section.id}`} className="structured-custom">
          <div className="structured-custom-head">
            <input aria-label={`Title of Custom Section ${index + 1}`} value={section.title} maxLength={200} disabled={!editable}
              onChange={(event) => update(index, { title: event.target.value })} />
            {mark?.(section)}
            {!(linesOnly && !section.lines.length && hasText(section.content)) && (
              <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${section.title || `custom section ${index + 1}`}`} disabled={!editable}
                onClick={() => onChange({ ...document, customSections: sections.filter((_, at) => at !== index) })}><Trash2 size={14} aria-hidden /></Button>
            )}
          </div>
          {!linesOnly && (phone
            ? <PhoneRichText {...text} label={`Text of ${section.title || `custom section ${index + 1}`}`} value={section.content} disabled={!editable} onChange={(content) => update(index, { content })} />
            : <RichField {...text} label={`Text of ${section.title || `custom section ${index + 1}`}`} value={section.content} disabled={!editable}
              onChange={(content) => update(index, { content })} />)}
          {priced && (phone
            ? <PhoneCustomLines section={section} editable={editable} onChange={(lines) => update(index, { lines })} />
            : <CustomLines section={section} editable={editable} onChange={(lines) => update(index, { lines })} />)}
        </article>
      ))}
      <Button variant="outline" disabled={!editable || sections.length >= 30}
        onClick={() => onChange({ ...document, customSections: [...sections, blankCustomSection()] })}>
        <Plus size={14} aria-hidden /><T id="structured-editor.custom.add">Add Custom Section</T>
      </Button>
    </div>
  );
}

function CustomLines({ section, editable, onChange }: { section: CustomSection; editable: boolean; onChange: (lines: CustomSection["lines"]) => void }) {
  // Amounts stay as typed until they are dollars.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const noPrice = useCopy("structured-editor.priced.no-price", "No price");
  const label = section.title || "custom section";
  return (
    <div className="structured-custom-lines">
      {/* Column headings; the amount is optional (empty: no amount). */}
      {section.lines.length > 0 && (
        <div className="structured-custom-line structured-custom-columns">
          <span><T id="structured-editor.custom.column.item">Item</T></span>
          <span><T id="structured-editor.custom.column.amount">Amount</T></span>
        </div>
      )}
      {section.lines.map((line, index) => (
        <div key={line.id} className="structured-custom-line structured-custom-row">
          <input aria-label={`Priced Line ${index + 1} Name in ${label}`} value={line.name} maxLength={200} disabled={!editable}
            onChange={(event) => onChange(section.lines.map((one, at) => (at === index ? { ...one, name: event.target.value } : one)))} />
          <input aria-label={`Priced Line ${index + 1} Amount in ${label}`} inputMode="decimal" disabled={!editable} placeholder={noPrice}
            value={typed[line.id] ?? (line.amountCents === null ? "" : (line.amountCents / 100).toFixed(2))}
            onChange={(event) => {
              setTyped({ ...typed, [line.id]: event.target.value });
              const cents = parseDollars(event.target.value);
              if (cents !== undefined) onChange(section.lines.map((one, at) => (at === index ? { ...one, amountCents: cents } : one)));
            }} />
          <span className="muted structured-custom-amount">{line.amountCents === null ? "" : formatCents(line.amountCents)}</span>
          <Button variant="destructive-ghost" size="icon" aria-label={`Remove Priced Line ${index + 1} in ${label}`} disabled={!editable}
            onClick={() => onChange(section.lines.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden /></Button>
        </div>
      ))}
      <Button variant="ghost" disabled={!editable || section.lines.length >= 50}
        onClick={() => onChange([...section.lines, { id: newId("line"), name: "", amountCents: null }])}>
        <Plus size={14} aria-hidden /><T id="structured-editor.custom.add-line">Add Priced Line</T>
      </Button>
    </div>
  );
}

// A phone shows a section's text as it reads; a tap opens the same
// editor as on desktop, full width.
type RichNodeLike = { type?: string; text?: string; content?: RichNodeLike[] };
const hasText = (node: RichNodeLike): boolean => Boolean(node.text?.trim()) || node.type === "image" || (node.content ?? []).some(hasText);
function PhoneRichText({ label, value, style, pictures, disabled, onChange }: Pick<Parameters<typeof RichField>[0], "label" | "value" | "style" | "pictures" | "onChange"> & { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  if (open && !disabled) return <RichField label={label} value={value} style={style} pictures={pictures} onChange={onChange} />;
  return (
    <button type="button" className="doc-phone-rich" aria-label={label} disabled={disabled} onClick={() => setOpen(true)}>
      {hasText(value as RichNodeLike) ? <RichView doc={value} pictures={pictures} /> : <span className="muted"><T id="structured-editor.phone.add-text">Tap to add text</T></span>}
    </button>
  );
}

// A custom section's priced lines on a phone: the name and the
// amount ("No price" when it has none), "⋯" for the sheet.
function PhoneCustomLines({ section, editable, onChange }: { section: CustomSection; editable: boolean; onChange: (lines: CustomSection["lines"]) => void }) {
  const [sheet, setSheet] = useState<string | null>(null);
  const noPrice = useCopy("structured-editor.priced.no-price", "No price");
  const label = section.title || "custom section";
  const lines = section.lines;
  const at = lines.findIndex((line) => line.id === sheet);
  const open = lines[at];
  const close = () => setSheet(null);
  const update = (change: Partial<CustomSection["lines"][number]>) => onChange(lines.map((one, index) => (index === at ? { ...one, ...change } : one)));
  return (
    <div className="structured-custom-lines">
      <ol className="doc-phone-rows" aria-label={`Priced Lines in ${label}`}>
        {lines.map((line, index) => (
          <PhoneRow key={line.id} name={line.name || "—"} label={line.name || `priced line ${index + 1}`}
            end={line.amountCents === null ? <span className="doc-phone-row-under">{noPrice}</span> : formatCents(line.amountCents)}
            onOpen={editable ? () => setSheet(line.id) : undefined} />
        ))}
      </ol>
      <PhoneAdd disabled={!editable || lines.length >= 50} onClick={() => {
        const id = newId("line");
        onChange([...lines, { id, name: "", amountCents: null }]);
        setSheet(id);
      }}>
        <T id="structured-editor.custom.add-line">Add Priced Line</T>
      </PhoneAdd>
      {open && (
        <RowSheet title={open.name || "—"} description={section.title} onClose={close}
          actions={<SheetActions editable={editable} onDone={close}
            move={{ index: at, count: lines.length, onMove: (by) => onChange(move(lines, at, by)) }}
            onRemove={() => { close(); onChange(lines.filter((_, index) => index !== at)); }} />}>
          <SheetField label={<T id="structured-editor.custom.column.item">Item</T>}>
            <input value={open.name} maxLength={200} disabled={!editable} onChange={(event) => update({ name: event.target.value })} />
          </SheetField>
          <SheetField label={<T id="structured-editor.custom.column.amount">Amount</T>}>
            <Price label={`Priced Line ${at + 1} Amount in ${label}`} cents={open.amountCents} locked={false} disabled={!editable} allowEmpty
              onChange={(amountCents) => update({ amountCents })} />
          </SheetField>
        </RowSheet>
      )}
    </div>
  );
}

// --- Photos ----------------------------------------------------------------------

export function PhotosEditor({ block, context, document, editable, onChange, onError, pictureUrls, onPictures }: BlockProps & { block: BlockOf<"photos"> }) {
  // The event's photos, once the proposal's lead has an event.
  const eventPhotos = useResource(["attachments", "event", context.eventId], () => attachmentsApi.list("event", context.eventId ?? ""), { enabled: Boolean(context.eventId) });
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const photos = document.photos;
  const full = photos.length >= block.maxPhotos;
  const available = (eventPhotos.data ?? []).filter((one) => one.kind === "photo" && !photos.some((photo) => photo.attachmentId === one.id));
  const add = (attachment: { id: string; caption: string; urls: Partial<Record<string, string>> }) => {
    if (full) return onError(`This template allows at most ${block.maxPhotos} photos.`);
    const url = attachment.urls.display ?? attachment.urls.thumb;
    if (url) onPictures({ [attachment.id]: url });
    onChange({ ...document, photos: [...photos, { id: newId("photo"), attachmentId: attachment.id, caption: attachment.caption }] });
  };
  const update = (index: number, change: Partial<DocumentPhoto>) =>
    onChange({ ...document, photos: photos.map((photo, at) => (at === index ? { ...photo, ...change } : photo)) });
  return (
    <div className="structured-photos">
      <p className="doc-card-hint"><T id="structured-editor.photos.limit" values={{ count: photos.length, max: block.maxPhotos }}>{"{count} of {max} photos"}</T></p>
      <ol className="structured-photo-list">
        {photos.map((photo, index) => (
          <li key={photo.id} className="structured-photo">
            {pictureUrls[photo.attachmentId] ? <img src={pictureUrls[photo.attachmentId]} alt={photo.caption || `Photo ${index + 1}`} /> : <span className="structured-photo-missing" />}
            <input aria-label={`Caption for Photo ${index + 1}`} value={photo.caption} maxLength={300} disabled={!editable}
              onChange={(event) => update(index, { caption: event.target.value })} />
            <span>
              <Button variant="ghost" size="icon" aria-label={`Move Photo ${index + 1} Up`} disabled={!editable || index === 0}
                onClick={() => onChange({ ...document, photos: move(photos, index, -1) })}><ArrowUp size={14} aria-hidden /></Button>
              <Button variant="ghost" size="icon" aria-label={`Move Photo ${index + 1} Down`} disabled={!editable || index === photos.length - 1}
                onClick={() => onChange({ ...document, photos: move(photos, index, 1) })}><ArrowDown size={14} aria-hidden /></Button>
              <Button variant="destructive-ghost" size="icon" aria-label={`Remove Photo ${index + 1}`} disabled={!editable}
                onClick={() => onChange({ ...document, photos: photos.filter((_, at) => at !== index) })}><Trash2 size={14} aria-hidden /></Button>
            </span>
          </li>
        ))}
      </ol>
      {available.length > 0 && (
        <div className="structured-photo-picker">
          <h4><T id="structured-editor.photos.from-event">From the Event's Photos</T></h4>
          <ul>
            {available.map((one) => (
              <li key={one.id}>
                <button type="button" disabled={!editable || full} aria-label={`Add Photo ${one.caption || one.fileName}`} onClick={() => add(one)}>
                  {one.urls.thumb ? <img src={one.urls.thumb} alt="" /> : one.fileName}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button variant="outline" disabled={!editable || full || uploading} onClick={() => fileInput.current?.click()}>
        <ImagePlus size={14} aria-hidden />{uploading ? <T id="structured-editor.photos.uploading">Uploading…</T> : <T id="structured-editor.photos.upload">Upload Photos</T>}
      </Button>
      <input ref={fileInput} type="file" accept="image/*" multiple hidden aria-label="Upload Photos"
        onChange={async (event) => {
          const files = [...(event.target.files ?? [])].slice(0, block.maxPhotos - photos.length);
          event.target.value = "";
          if (!files.length) return;
          setUploading(true);
          try {
            let next = photos;
            const urls: Record<string, string> = {};
            for (const file of files) {
              const uploaded = await uploadPhoto(file, { area: "marketing", eventId: context.eventId ?? undefined, label: "" });
              const url = uploaded.urls.display ?? uploaded.urls.thumb;
              if (url) urls[uploaded.id] = url;
              next = [...next, { id: newId("photo"), attachmentId: uploaded.id, caption: "" }];
            }
            onPictures(urls);
            onChange({ ...document, photos: next });
            eventPhotos.reload();
          } catch (cause) {
            onError((cause as Error).message);
          } finally {
            setUploading(false);
          }
        }} />
    </div>
  );
}
