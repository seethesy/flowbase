import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Lock, Plus, Trash2, X } from "lucide-react";
import { blockTitle, type BlockOf, type TemplateBlock } from "../../../shared/document-template";
import { timelineWhoLabel, type EventTimeline, type TimelineEntry, type TimelineWho, type TimelineWhoInput } from "../../../shared/event-timeline";
import {
  BEO_LINE_NOTE_MAX,
  beoLineKey,
  beoPartLabels,
  beoTimelineRows,
  changedBeoParts,
  drinkLineKeys,
  droppedLineNotes,
  pruneLineNotes,
  type StructuredBeo,
} from "../../../shared/structured-beo";
import { beoPartsSchema, type BeoParts, type BeoProposalPart, type BeoTimelineRow, type StructuredDocument } from "../../../shared/structured-document";
import { formatBusinessDate, formatBusinessDateTime, parseTimeText } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Button, ErrorText, LoadingSkeleton } from "../../components/shared";
import { AutoGrowTextarea } from "../../components/shared/auto-grow-textarea";
import { Dialog } from "../../components/shared/dialog";
import { TimeInput } from "../../components/shared/time-input";
import { eventTimelineApi } from "../../services/event-timeline";
import { beoApi } from "../../services/beo";
import { putToStorage } from "../../services/attachments";
import { DownloadMenu } from "../documents/export/download-menu";
import { saveBlob } from "../documents/export/download";
import { beoFileName, type ExportFormat } from "../documents/export/file-names";
import type { DocImage } from "../documents/export/doc-model";
import { DocumentPreview } from "../documents/render/document-preview";
import { buildProposalModel } from "../documents/render/proposal-model";
import { loadPictures, renderInputOf, structuredFiles } from "../documents/render/structured-files";
import { blankCustomSection, CustomSections, FieldsEditor, PhotosEditor, type BlockProps } from "../sales/structured-editor/structured-editor";
import { Chip, ColorKey, EditLockNotice, EditorCard, EditorToolbar, SectionsRail, useEditLock, type ColorKeyEntry, type RailItem } from "../sales/structured-editor/editor-chrome";
import { RichView } from "../sales/structured-editor/rich-view";
import { useUploadError } from "../common/upload-error";
import "../sales/structured-editor/structured-editor.css";
import "./structured-beo.css";

// FLOW-521: the BEO in the structured editor. Built from the proposal and the
// event (Generate BEO on a structured proposal), with three kinds of values:
// Fields save to the event as in the proposal editor; Menu, Drinks, Staff and
// Setup come from the proposal, read-only until Override; custom sections,
// photos, the timeline and kitchen notes belong to this BEO. A newer proposal
// version shows "Proposal changed" and Review changes applies it (overrides
// kept). Save renders the PDF (FLOW-516's renderer, the BEO template's styles)
// into Documents with the document. Never a price (FLOW-143 AC2). FLOW-844:
// it has the proposal editor's look (editor-chrome.css): one header block,
// soft section cards with a kind bar and a state chip, compact rows.

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const move = <Item,>(list: Item[], index: number, by: number) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item);
  return next;
};
const partsOf = (document: StructuredDocument): BeoParts => document.beo ?? beoPartsSchema.parse({});
const partOf: Partial<Record<BlockOf<"priced">["section"], BeoProposalPart>> = {
  catering_quote: "menu", drinks: "drinks", staffing: "staff", rentals: "setup",
};

export type BeoApproval = {
  canRequest: boolean;
  onRequest: () => Promise<void>;
  // FLOW-844: the BEO's status (and when it was approved) on the header's
  // first line; the saved PDF and Approve after the editor's own actions.
  // Approve is the header's one filled button when it is there.
  status?: ReactNode;
  links?: ReactNode;
  approve?: ReactNode;
};

export function StructuredBeoEditor({ eventId, approval }: { eventId: string; approval?: BeoApproval }) {
  const uploadError = useUploadError();
  const [data, setData] = useState<StructuredBeo | null>(null);
  const [document, setDocument] = useState<StructuredDocument | null>(null);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  // Review changes: the BEO as the re-sync makes it, worked out when the review opens.
  const [resynced, setResynced] = useState<StructuredDocument | null>(null);
  const [pictureUrls, setPictureUrls] = useState<Record<string, string>>({});
  const [pictures, setPictures] = useState<Map<string, DocImage>>(new Map());
  const dirtyRef = useRef(false);

  const load = useCallback((loaded: StructuredBeo) => {
    setData(loaded);
    setDocument(loaded.context.document);
    setPictureUrls(loaded.context.pictures);
    dirtyRef.current = false;
    setDirty(false);
  }, []);
  useEffect(() => {
    let live = true;
    beoApi.structured(eventId).then((loaded) => { if (live) load(loaded); }).catch((cause: Error) => { if (live) setError(cause.message); });
    return () => { live = false; };
  }, [eventId, load]);
  useEffect(() => {
    let live = true;
    void loadPictures(pictureUrls).then((loaded) => { if (live) setPictures(loaded); });
    return () => { live = false; };
  }, [pictureUrls]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // FLOW-615 AC5: one editor at a time; anyone else reads it until Take over.
  const canEdit = Boolean(data?.canEdit);
  const { lock, mine, takeOver } = useEditLock(
    (takeOver) => beoApi.editLock(eventId, takeOver),
    () => beoApi.releaseEditLock(eventId),
    canEdit,
  );

  const editable = Boolean(canEdit && mine && document && !saving);
  const change = (next: StructuredDocument) => {
    setDocument(next);
    dirtyRef.current = true;
    setDirty(true);
  };
  const setParts = (next: Partial<BeoParts>) => document && change({ ...document, beo: { ...partsOf(document), ...next } });
  // A field saved to the event: its values now.
  const refreshValues = useCallback(async () => {
    const latest = await beoApi.structured(eventId);
    setData((current) => current && { ...current, context: { ...current.context, values: latest.context.values, guestCount: latest.context.guestCount } });
    setDocument((current) => current && { ...current, values: latest.context.values });
  }, [eventId]);
  // The event's timeline changed (saved to the event): the BEO's Schedule follows,
  // and the printed BEO needs saving again.
  const timelineSaved = useCallback((timeline: BeoTimelineRow[]) => {
    setDocument((current) => current && { ...current, beo: { ...partsOf(current), timeline } });
    dirtyRef.current = true;
    setDirty(true);
  }, []);

  const lockedHint = useCopy("structured-beo.locked.label", "Locked text · edited only in Settings › Templates");
  const changed = useMemo(() => changedBeoParts((data?.changedSinceApproval ?? []).map((one) => one.key)), [data]);
  const input = useMemo(() => (data && document ? { ...renderInputOf(data.context, document, pictures), changedParts: changed } : null), [data, document, pictures, changed]);
  const model = useMemo(() => (preview && input ? buildProposalModel(input) : null), [preview, input]);

  const exportFile = async (format: ExportFormat) => {
    if (!input || !data) return;
    const { docx, pdf } = await structuredFiles(input);
    saveBlob(format === "docx" ? docx : pdf, beoFileName(data.context.eventTitle, format));
  };
  const save = async () => {
    if (!input || !data || !document) return;
    setSaving(true);
    setError("");
    try {
      const { pdf } = await structuredFiles(input);
      const ticket = await beoApi.saveStart(eventId, { fileName: beoFileName(data.context.eventTitle, "pdf"), size: pdf.size });
      await putToStorage(ticket.url, ticket.headers, pdf);
      load(await beoApi.saveComplete(eventId, ticket.attachmentId, document));
    } catch (cause) {
      setError(uploadError(cause));
    } finally {
      setSaving(false);
    }
  };
  // Review changes (AC2): the changes listed, with the line notes the re-sync
  // drops, then the newer version applied here (overridden parts, the
  // timeline, custom sections and the notes of lines still there kept), saved
  // with Save as new version.
  const review = async () => {
    if (!document) return;
    setError("");
    setResynced(null);
    setReviewing(true);
    try {
      setResynced((await beoApi.resync(eventId, document)).document);
    } catch (cause) {
      setError((cause as Error).message);
      setReviewing(false);
    }
  };
  const apply = () => {
    if (!resynced || !data) return;
    change(resynced);
    setData({ ...data, proposalChanged: null });
    setReviewing(false);
  };

  if (error && !data) return <ErrorText message={error} />;
  if (!data || !document) return <LoadingSkeleton />;
  const parts = partsOf(document);

  if (preview)
    return (
      <div className="structured-preview">
        <div className="structured-preview-bar">
          <Button variant="outline" onClick={() => setPreview(false)}><ArrowLeft size={14} aria-hidden /><T id="structured-beo.preview.back">Back to editor</T></Button>
          <span className="muted"><T id="structured-beo.preview.note">Preview: exactly what the PDF contains.</T></span>
        </div>
        <DocumentPreview model={model} />
      </div>
    );

  const props: Omit<BlockProps, "block"> = {
    context: data.context, document, editable, onChange: change, onError: setError, onEventSaved: refreshValues,
    pictureUrls, onPictures: (more) => setPictureUrls((current) => ({ ...current, ...more })), customAllowed: true,
  };
  const sections = beoSections(data.context.template.content.blocks);
  const overriddenNote = <T id="structured-beo.rail.overridden">Overridden</T>;
  const rail: RailItem[] = sections.map((section) => ({
    id: section.key, href: `#beo-${section.key}`, label: sectionLabels[section.key], custom: section.key === "custom",
    kind: section.part && parts.overridden.includes(section.part) ? "overridden" : sectionKinds[section.key],
    note: section.part && parts.overridden.includes(section.part) ? overriddenNote : undefined,
  }));
  const proposalChanged = data.proposalChanged;
  const dropped = reviewing && resynced ? droppedLineNotes(document, resynced) : [];
  const recipeNotes = data.recipeNotes;
  // Someone else has it open, or no right to edit: the values read as plain text.
  const readOnly = !canEdit || lock.status === "held" || lock.status === "lost" || lock.status === "refused";
  return (
    <div className={`structured-editor structured-beo${readOnly ? " is-read-only" : ""}`}>
      <PageGrid pageKey="beo.structured">
        <Block id="head" name="Editor bar" h={4}>
          {/* FLOW-844: one header block: the title, Built from and the status,
              then the actions with the save state. */}
          <EditorToolbar stacked
            crumbs={
              <nav aria-label="BEO and version" className="structured-editor-crumbs structured-beo-title">
                <T id="structured-beo.head.crumb">BEO</T>{" › "}
                {data.savedPdf
                  ? <T id="structured-beo.head.version" values={{ number: data.savedPdf.versionNumber }}>{"Version {number}"}</T>
                  : <T id="structured-beo.head.not-saved">Not saved yet</T>}
              </nav>
            }
            badges={
              <>
                {parts.builtFrom && (
                  <Chip kind="proposal">
                    <T id="structured-beo.head.built-from" values={{ version: parts.builtFrom.versionNumber, title: data.context.proposalTitle }}>{"Built from Proposal v{version}"}</T>
                  </Chip>
                )}
                {approval?.status}
              </>
            }
            state={canEdit && !mine && lock.status !== "pending"
              ? <T id="structured-beo.head.read-only">Read-only</T>
              : dirty ? <T id="structured-beo.head.unsaved">Draft · unsaved changes</T> : <T id="structured-beo.head.saved">No unsaved changes</T>}
            actions={
              <>
                <Button variant="outline" onClick={() => setPreview(true)}><T id="structured-beo.head.preview">Preview</T></Button>
                <DownloadMenu label={`${data.context.eventTitle} BEO`} onDownload={exportFile} />
                {approval && (
                  <Button variant="outline" disabled={!approval.canRequest || !mine || dirty} onClick={() => void approval.onRequest()}>
                    <T id="structured-beo.head.request-approval">Request approval</T>
                  </Button>
                )}
                {data.canEdit && (
                  <Button variant={approval?.approve ? "outline" : "default"} disabled={!editable || !dirty} onClick={() => void save()}>
                    {saving ? <T id="structured-beo.head.saving">Saving…</T> : <T id="structured-beo.head.save">Save as new version</T>}
                  </Button>
                )}
                {approval?.links}
                {approval?.approve}
              </>
            }
          />
          <EditLockNotice lock={lock} onTakeOver={takeOver}
            held={(values) => <T id="structured-beo.lock.held" values={values}>{"{name} is editing this BEO (since {since}). You're viewing it read-only."}</T>}
            lost={(values) => <T id="structured-beo.lock.lost" values={values}>{"{name} took over editing. You can't save your changes here now."}</T>} />
          <ErrorText message={error} />
        </Block>
        <Block id="notices" name="Proposal changed and changes since approval" h={6}>
          {proposalChanged && (
            <div role="status" className="doc-strip doc-strip--kind structured-kind-proposal structured-beo-changed">
              <div className="structured-beo-changed-text">
                <strong>
                  <T id="structured-beo.proposal-changed.title">Proposal changed</T>{": "}
                  {proposalChanged.changes.map((one) => changeText(one)).join(", ")}
                </strong>
                <p>
                  <T id="structured-beo.proposal-changed.saved" values={{ name: proposalChanged.savedBy || "Someone", version: proposalChanged.versionNumber, when: formatBusinessDateTime(new Date(proposalChanged.savedAt)) }}>
                    {"{name} saved Proposal v{version} on {when}."}
                  </T>{" "}
                  <T id="structured-beo.proposal-changed.keeps">Overridden sections, the timeline and custom sections are kept.</T>
                </p>
                <ul className="structured-beo-chips" aria-label="What changed">
                  {proposalChanged.changes.map((one) => <li key={one.key} className="pill doc-chip structured-kind-proposal">{changeText(one)}</li>)}
                </ul>
              </div>
              {data.canEdit && <Button variant="outline" className="doc-strip-end" disabled={!editable} onClick={() => void review()}><T id="structured-beo.proposal-changed.review">Review changes</T></Button>}
            </div>
          )}
          {data.changedSinceApproval.length > 0 && (
            <section className="doc-summary structured-beo-approval" aria-label="Changed since approval">
              <h4><T id="structured-beo.approval.title">Changed since approval</T></h4>
              <ul>
                {data.changedSinceApproval.map((one) => (
                  <li key={one.key}>
                    <strong>{one.label}</strong> <small className="muted">{[one.changedBy, formatBusinessDateTime(new Date(one.changedAt))].filter(Boolean).join(" · ")}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </Block>
        <Block id="sections" name="BEO sections" h={40}>
          <ColorKey entries={beoKey} />
          <div className="structured-editor-body">
            <SectionsRail items={rail} sections={document.customSections} editable={editable}
              onSections={(customSections) => change({ ...document, customSections })}
              footer={data.canEdit && (
                <Button variant="ghost" className="structured-rail-add" disabled={!editable || document.customSections.length >= 30}
                  onClick={() => change({ ...document, customSections: [...document.customSections, blankCustomSection()] })}>
                  <Plus size={14} aria-hidden /><T id="structured-beo.rail.add-custom">Custom section</T>
                </Button>
              )} />
            <div className="structured-editor-blocks structured-beo-page" role="region" aria-label="BEO document">
              <LockedHeader blocks={data.context.template.content.blocks} values={data.context.values} hint={lockedHint} />
              {sections.map((section) => (
                <BeoSectionView key={section.key} section={section} props={props} parts={parts} setParts={setParts} eventId={eventId} onTimeline={timelineSaved} recipeNotes={recipeNotes} />
              ))}
            </div>
          </div>
        </Block>
      </PageGrid>
      <Dialog open={reviewing} onClose={() => setReviewing(false)} size="md"
        title={<T id="structured-beo.review.title" values={{ version: proposalChanged?.versionNumber ?? "" }}>{"Changes in Proposal v{version}"}</T>}
        actions={
          <>
            <Button variant="outline" onClick={() => setReviewing(false)}><T id="structured-beo.review.cancel">Cancel</T></Button>
            <Button disabled={!resynced} onClick={apply}><T id="structured-beo.review.apply">Apply changes</T></Button>
          </>
        }>
        <ul className="structured-beo-review" aria-label="Proposal changes">
          {(proposalChanged?.changes ?? []).map((one) => {
            const kept = one.key in partOfChange && parts.overridden.includes(partOfChange[one.key]);
            return (
              <li key={one.key}>
                {changeText(one)}
                {kept && <small className="muted"> <T id="structured-beo.review.kept">Overridden here: kept as it is</T></small>}
              </li>
            );
          })}
        </ul>
        {dropped.length > 0 && (
          <>
            <p><T id="structured-beo.review.dropped-notes">These notes are on lines the proposal no longer has. They will be dropped:</T></p>
            <ul className="structured-beo-review" aria-label="Notes that will be dropped">
              {dropped.map((one) => <li key={one.key}><strong>{one.name}</strong>{": "}<em className="structured-beo-note-text">{one.note}</em></li>)}
            </ul>
          </>
        )}
        <p className="muted"><T id="structured-beo.review.keeps">The timeline, kitchen notes, custom sections, photos and the notes of lines still there stay as they are.</T></p>
      </Dialog>
    </div>
  );
}

// The notice's words for one change, e.g. "Guests 120 → 135".
const changeText = (one: { key: string; label: string; from: string; to: string }) =>
  one.key === "guests" ? `${one.label} ${one.from || "—"} → ${one.to || "—"}` : one.label;
const partOfChange: Record<string, BeoProposalPart> = { menu: "menu", drinks: "drinks", staff: "staff", setup: "setup" };

// FLOW-844: in the proposal editor's order and words (locked, field, the
// event's sections, custom, photos); Overridden is the BEO's own. FLOW-845:
// the event's sections are named as the BEO template builder names them.
const beoKey: ColorKeyEntry[] = [
  { kind: "locked", label: <T id="structured-beo.key.locked">Locked text</T> },
  { kind: "fields", label: <T id="structured-beo.key.field">Field</T> },
  { kind: "proposal", label: <T id="structured-beo.key.proposal">Section from the event</T> },
  { kind: "overridden", label: <T id="structured-beo.key.overridden">Overridden</T> },
  { kind: "custom", label: <T id="structured-beo.key.custom">Custom section</T> },
  { kind: "photos", label: <T id="structured-beo.key.photos">Photos</T> },
];

// --- The sections (FLOW-615, FLOW-844) -----------------------------------------------------

type SectionKey = "summary" | BeoProposalPart | "timeline" | "photos" | "custom";
type BeoSection = { key: SectionKey; part?: BeoProposalPart; blocks: TemplateBlock[] };
const sectionLabels: Record<SectionKey, ReactNode> = {
  summary: <T id="structured-beo.section.summary">Event summary</T>,
  menu: <T id="structured-beo.section.menu">Menu</T>,
  drinks: <T id="structured-beo.section.drinks">Drinks</T>,
  staff: <T id="structured-beo.section.staff">Staff</T>,
  setup: <T id="structured-beo.section.setup">Setup & decor</T>,
  timeline: <T id="structured-beo.section.timeline">Timeline</T>,
  photos: <T id="structured-beo.section.photos">Photos</T>,
  custom: <T id="structured-beo.section.custom">Custom sections</T>,
};
const sectionNames: Record<SectionKey, string> = {
  summary: "Event summary", menu: "Menu", drinks: "Drinks", staff: "Staff", setup: "Setup & decor",
  timeline: "Timeline", photos: "Photos", custom: "Custom sections",
};
const sectionKinds: Record<SectionKey, string> = {
  summary: "fields", menu: "proposal", drinks: "proposal", staff: "proposal", setup: "proposal",
  timeline: "fields", photos: "photos", custom: "custom",
};

// The Sections rail's order: Event summary, Menu, Drinks, Staff, Setup & decor,
// Timeline, Photos, then the custom sections. Proposal parts and Photos show
// when the BEO template has them. Each menu group's kitchen note sits under the
// group's dishes in Menu.
function beoSections(blocks: TemplateBlock[]): BeoSection[] {
  const priced = (part: BeoProposalPart) => blocks.filter((block) => block.kind === "priced" && partOf[block.section] === part);
  const list: BeoSection[] = [{ key: "summary", blocks: blocks.filter((block) => block.kind === "fields") }];
  for (const part of ["menu", "drinks", "staff", "setup"] as const) {
    const found = priced(part);
    if (found.length) list.push({ key: part, part, blocks: found });
  }
  list.push({ key: "timeline", blocks: [] });
  const photos = blocks.filter((block) => block.kind === "photos");
  if (photos.length) list.push({ key: "photos", blocks: photos });
  list.push({ key: "custom", blocks: [] });
  return list;
}

function BeoSectionView({ section, props, parts, setParts, eventId, onTimeline, recipeNotes }: {
  section: BeoSection;
  props: Omit<BlockProps, "block">;
  parts: BeoParts;
  setParts: (next: Partial<BeoParts>) => void;
  eventId: string;
  onTimeline: (rows: BeoTimelineRow[]) => void;
  // Each recipe's BEO note, for "Use recipe note".
  recipeNotes: Record<string, string>;
}) {
  const { document, editable } = props;
  const overridden = Boolean(section.part && parts.overridden.includes(section.part));
  const kind = overridden ? "overridden" : sectionKinds[section.key];
  // The state chip at the card's top right.
  const tag = (
    <Chip kind={kind}>
      {overridden ? <T id="structured-beo.part.overridden">Overridden</T>
        : section.part ? <T id="structured-beo.part.from-proposal">From the proposal</T>
          : section.key === "photos" ? <T id="structured-beo.tag.photos">Photos</T>
            : section.key === "custom" ? <T id="structured-beo.tag.custom">Custom section</T>
              : <T id="structured-beo.tag.field">Field</T>}
    </Chip>
  );
  const card = (body: ReactNode, action?: ReactNode) => (
    <EditorCard id={`beo-${section.key}`} kind={kind} label={sectionNames[section.key]} title={sectionLabels[section.key]}
      className="structured-beo-section" aside={<>{tag}{action}</>}>
      {body}
    </EditorCard>
  );
  if (section.key === "custom") return card(<CustomSections document={document} editable={editable} onChange={props.onChange} priced={false} />);
  let body: ReactNode = null;
  let action: ReactNode;
  switch (section.key) {
    case "summary":
      body = (
        <>
          {section.blocks.map((block) => block.kind === "fields" && block.fields.length > 0 && <FieldsEditor key={block.id} {...props} block={{ ...block, schedule: false }} />)}
          <dl className="structured-fields">
            <div className="structured-field">
              <dt><T id="structured-beo.summary.transportation">Transportation</T></dt>
              <dd><span className="structured-field-readonly">{parts.transportation || "—"} <small className="muted"><T id="structured-beo.summary.from-event">From the event</T></small></span></dd>
            </div>
            <div className="structured-field">
              <dt><T id="structured-beo.summary.components">Components</T></dt>
              <dd><input aria-label="Components" value={parts.components} maxLength={500} disabled={!editable} onChange={(event) => setParts({ components: event.target.value })} /></dd>
            </div>
          </dl>
        </>
      );
      break;
    case "menu": case "drinks": case "staff": case "setup": {
      const part = section.key;
      const label = beoPartLabels[part];
      // A quiet link at the card's top right.
      action = editable && (overridden
        ? <button type="button" className="doc-text-button" aria-label={`Use the proposal's ${label}`} onClick={() => setParts({ overridden: parts.overridden.filter((one) => one !== part) })}>
          <T id="structured-beo.part.use-proposal">Use the proposal's (next re-sync)</T>
        </button>
        : <button type="button" className="doc-text-button" aria-label={`Override ${label}`} onClick={() => setParts({ overridden: [...parts.overridden, part] })}>
          <T id="structured-beo.part.override">Override</T>
        </button>);
      body = <ProposalPart part={part} props={props} open={editable && overridden} parts={parts} setParts={setParts} recipeNotes={recipeNotes} />;
      break;
    }
    case "timeline":
      body = <TimelineEditor eventId={eventId} stored={parts.timeline} editable={editable} onSaved={onTimeline} onError={props.onError} />;
      break;
    case "photos":
      body = section.blocks.map((block) => block.kind === "photos" && <PhotosEditor key={block.id} {...props} block={block} />);
      break;
  }
  return card(body, action);
}

// The locked header text (edited only in Settings › Templates): a card with
// the Locked text chip, the hint as its tooltip.
function LockedHeader({ blocks, values, hint }: { blocks: TemplateBlock[]; values: Record<string, string>; hint: string }) {
  const locked = blocks.filter((block) => block.kind === "locked");
  if (!locked.length) return null;
  const title = locked.map((block) => blockTitle(block)).join(" · ");
  return (
    <EditorCard id="beo-locked" kind="locked" label="Locked text" title={title}
      aside={<Chip kind="locked" icon={<Lock size={11} aria-hidden />} title={hint}><T id="structured-beo.tag.locked">Locked text</T></Chip>}>
      {locked.map((block) => block.kind === "locked" && <RichView key={block.id} doc={block.content} values={values} />)}
    </EditorCard>
  );
}

// --- From the proposal (AC1, AC2) ----------------------------------------------------

// A line's note: "Add note" at the end of a line with none; the note in
// italics under its line, pressed to edit it; the box under the line while it
// is written. Clearing the text removes the note. Notes are the BEO's, so they
// can be written whether or not the section is overridden.
type NoteLine = { key: string; name: string; recipeId?: string | null };
type LineNoteParts = { control: ReactNode; body: ReactNode };

function NoteBox({ line, value, recipeNote, onChange, onClose }: {
  line: NoteLine;
  value: string;
  recipeNote: string;
  onChange: (value: string) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="structured-beo-note-box"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onClose(); }}>
      <AutoGrowTextarea ref={box} autoFocus aria-label={`Note for ${line.name || "this line"}`} value={value} maxLength={BEO_LINE_NOTE_MAX}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") onClose(); }} />
      {!value && recipeNote && (
        <button type="button" className="doc-text-button" onClick={() => { onChange(recipeNote); box.current?.focus(); }}>
          <T id="structured-beo.note.use-recipe">Use recipe note</T>
        </button>
      )}
    </div>
  );
}

function useLineNotes(notes: Record<string, string>, editable: boolean, recipeNotes: Record<string, string>, onNote: (key: string, value: string) => void) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  return (line: NoteLine): LineNoteParts => {
    const note = notes[line.key] ?? "";
    const open = editable && openKey === line.key;
    const control = editable && !note && !open
      ? (
        <button type="button" className="doc-text-button structured-beo-add-note" aria-label={`Add note to ${line.name || "this line"}`} onClick={() => setOpenKey(line.key)}>
          <T id="structured-beo.note.add">Add note</T>
        </button>
      )
      : null;
    const body = open
      ? <NoteBox line={line} value={note} recipeNote={(line.recipeId && recipeNotes[line.recipeId]) || ""} onChange={(value) => onNote(line.key, value)} onClose={() => setOpenKey(null)} />
      : !note ? null
        : editable
          ? (
            <button type="button" className="structured-beo-note structured-beo-note-text" onClick={() => setOpenKey(line.key)}>
              <span className="sr-only"><T id="structured-beo.note.edit" values={{ name: line.name || "this line" }}>{"Edit note for {name}: "}</T></span>{note}
            </button>
          )
          : <p className="structured-beo-note structured-beo-note-text">{note}</p>;
    return { control, body };
  };
}

// A note set, or removed when its text is cleared.
const withNote = (notes: Record<string, string>, key: string, value: string) => {
  const next = { ...notes };
  if (value.trim()) next[key] = value;
  else delete next[key];
  return next;
};

// One line: the name (and anything beside it), the note control, the note
// under the line and the row's controls at its end.
// FLOW-844: an editable (overridden) line is a compact bordered row; a line
// from the proposal is plain text.
function LineRow({ as: Tag = "li", note, children, tools, open = false }: { as?: "li" | "div"; note: LineNoteParts; children: ReactNode; tools?: ReactNode; open?: boolean }) {
  return (
    <Tag className={`structured-beo-line${open ? " doc-row" : ""}`}>
      <span className="structured-beo-line-main">{children}</span>
      {note.control && <span className="structured-beo-line-note">{note.control}</span>}
      {note.body && <div className="structured-beo-line-body">{note.body}</div>}
      {tools}
    </Tag>
  );
}

function ProposalPart({ part, props, open, parts, setParts, recipeNotes }: {
  part: BeoProposalPart;
  props: Omit<BlockProps, "block">;
  // Overridden and editable: its lines can be edited.
  open: boolean;
  parts: BeoParts;
  setParts: (next: Partial<BeoParts>) => void;
  recipeNotes: Record<string, string>;
}) {
  const { document, editable } = props;
  // A removed line takes its note with it.
  const onChange = (next: StructuredDocument) => props.onChange(pruneLineNotes(next));
  const noteOf = useLineNotes(parts.lineNotes, editable, recipeNotes, (key, value) => setParts({ lineNotes: withNote(parts.lineNotes, key, value) }));
  const text = (aria: string, value: string, set: (value: string) => void, max = 200) =>
    open ? <input aria-label={aria} value={value} maxLength={max} onChange={(event) => set(event.target.value)} /> : <span>{value || "—"}</span>;
  const number = (aria: string, value: number, set: (value: number) => void) =>
    open ? <input aria-label={aria} inputMode="decimal" className="qty-input" value={String(value)} onChange={(event) => { const n = Number(event.target.value); if (Number.isFinite(n) && n >= 0) set(n); }} /> : <span>{value}</span>;
  const tools = (aria: string, index: number, count: number, onMove: (by: number) => void, onRemove: () => void) => open && (
    <span className="priced-row-tools">
      <Button variant="ghost" size="icon" aria-label={`Move ${aria} up`} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={12} aria-hidden /></Button>
      <Button variant="ghost" size="icon" aria-label={`Move ${aria} down`} disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown size={12} aria-hidden /></Button>
      <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${aria}`} onClick={onRemove}><Trash2 size={14} aria-hidden /></Button>
    </span>
  );

  if (part === "menu") {
    const catering = document.catering;
    const setMenu = (menuItems: StructuredDocument["catering"]["menuItems"]) => onChange({ ...document, catering: { ...catering, menuItems } });
    // FLOW-842: a custom item's row has its controls too.
    const setCustom = (customItems: StructuredDocument["catering"]["customItems"]) => onChange({ ...document, catering: { ...catering, customItems } });
    const groups = [...new Set(catering.menuItems.map((item) => item.group))];
    const guests = props.context.values.guestCount;
    // Each group's kitchen note, directly under its dishes (one for the whole
    // menu when no dish has a group).
    const kitchenNote = (group: string, label: ReactNode, aria: string) => (
      <label className="structured-beo-kitchen">
        <span>{label}</span>
        <AutoGrowTextarea aria-label={aria} value={parts.kitchenNotes[group] ?? ""} maxLength={2000} disabled={!editable}
          onChange={(event) => setParts({ kitchenNotes: { ...parts.kitchenNotes, [group]: event.target.value } })} />
      </label>
    );
    return (
      <div className="structured-beo-part">
        {guests && <p className="doc-card-hint"><T id="structured-beo.menu.for-guests" values={{ guests }}>{"For {guests} guests"}</T></p>}
        {groups.length === 0 && catering.customItems.length === 0 && <p className="doc-card-hint"><T id="structured-beo.menu.none">No menu items.</T></p>}
        {groups.map((group) => (
          <div key={group || "none"} className="structured-beo-group">
            <h4 className="doc-label">{group || <T id="structured-beo.menu.other">Other</T>}</h4>
            <ol className="structured-beo-lines">
              {catering.menuItems.map((item, index) => item.group !== group ? null : (
                <LineRow key={item.id} open={open} note={noteOf({ key: beoLineKey.menu(item), name: item.name, recipeId: item.recipeId })}
                  tools={tools(item.name, index, catering.menuItems.length, (by) => setMenu(move(catering.menuItems, index, by)), () => setMenu(catering.menuItems.filter((_, at) => at !== index)))}>
                  {text(`Menu item ${item.name}`, item.name, (name) => setMenu(catering.menuItems.map((one, at) => (at === index ? { ...one, name } : one))))}
                </LineRow>
              ))}
            </ol>
            {open && (
              <Button variant="ghost" onClick={() => setMenu([...catering.menuItems, { id: newId("menu"), recipeId: null, name: "New item", group }])}>
                <Plus size={14} aria-hidden /><T id="structured-beo.menu.add">Add menu item</T>
              </Button>
            )}
            {kitchenNote(group,
              <T id="structured-beo.menu.kitchen-note" values={{ group: group || "Other" }}>{"Kitchen note for {group}"}</T>,
              `Kitchen note for ${group || "Other"}`)}
          </div>
        ))}
        {catering.customItems.length > 0 && (
          <ol className="structured-beo-lines">
            {catering.customItems.map((item, index) => (
              <LineRow key={item.id} open={open} note={noteOf({ key: beoLineKey.custom(item), name: item.name })}
                tools={tools(item.name, index, catering.customItems.length, (by) => setCustom(move(catering.customItems, index, by)), () => setCustom(catering.customItems.filter((_, at) => at !== index)))}>
                {text(`Custom item ${item.name}`, item.name, (name) => setCustom(catering.customItems.map((one, at) => (at === index ? { ...one, name } : one))))}
                {item.details && <small className="muted">{item.details}</small>}
              </LineRow>
            ))}
          </ol>
        )}
        {groups.length === 0 && kitchenNote("", <T id="structured-beo.menu.kitchen-note-menu">Kitchen note</T>, "Kitchen note")}
      </div>
    );
  }

  if (part === "drinks") {
    const setDrinks = (drinks: StructuredDocument["drinks"]) => onChange({ ...document, drinks });
    return (
      <div className="structured-beo-part">
        {document.drinks.length === 0 && <p className="doc-card-hint"><T id="structured-beo.drinks.none">No drinks.</T></p>}
        <ol className="drink-cards">
          {document.drinks.map((pack, index) => {
            const keys = drinkLineKeys(pack);
            return (
              <li key={pack.id} className="drink-card" aria-label={pack.name}>
                <div className="drink-card-head">
                  {text(`Drink package ${index + 1} name`, pack.name, (name) => setDrinks(document.drinks.map((one, at) => (at === index ? { ...one, name } : one))))}
                  {tools(pack.name, index, document.drinks.length, (by) => setDrinks(move(document.drinks, index, by)), () => setDrinks(document.drinks.filter((_, at) => at !== index)))}
                </div>
                <ul className="structured-beo-lines structured-beo-drink-lines" aria-label={`${pack.name} drinks`}>
                  {pack.lines.map((line, at) => (
                    <LineRow key={keys[at]} open={open} note={noteOf({ key: keys[at], name: line, recipeId: pack.lineRefs[at]?.startsWith("menu:") ? pack.lineRefs[at].slice("menu:".length) : null })}
                      tools={open && (
                        <span className="priced-row-tools">
                          <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${line} from ${pack.name}`}
                            onClick={() => setDrinks(document.drinks.map((one, i) => (i === index ? { ...one, lines: one.lines.filter((_, j) => j !== at), lineRefs: one.lineRefs.filter((_, j) => j !== at) } : one)))}><Trash2 size={12} aria-hidden /></Button>
                        </span>
                      )}>
                      {text(`${pack.name} drink ${at + 1}`, line, (value) => setDrinks(document.drinks.map((one, i) => (i === index ? { ...one, lines: one.lines.map((l, j) => (j === at ? value : l)) } : one))))}
                    </LineRow>
                  ))}
                </ul>
                {open && (
                  // A drink added here is told apart by its own ref, so its note stays with it.
                  <Button variant="ghost" onClick={() => setDrinks(document.drinks.map((one, i) => (i === index ? { ...one, lines: [...one.lines, "New drink"], lineRefs: [...pack.lines.map((_, j) => one.lineRefs[j] ?? ""), `beo:${crypto.randomUUID()}`] } : one)))}>
                    <Plus size={14} aria-hidden /><T id="structured-beo.drinks.add-line">Add drink</T>
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  // Staff and Setup: a table, each line's note on a row of its own under it;
  // FLOW-842: the note control before the row's controls, Setup's columns
  // Item, Qty, Details.
  const tableRows = (cells: ReactNode[], note: LineNoteParts, end: ReactNode) => (
    <>
      <tr>
        {cells.map((cell, at) => <td key={at}>{cell}</td>)}
        <td className="structured-beo-row-end">{note.control}{end}</td>
      </tr>
      {note.body && <tr className="structured-beo-note-row"><td colSpan={cells.length + 1}>{note.body}</td></tr>}
    </>
  );

  if (part === "staff") {
    const setStaff = (staffing: StructuredDocument["staffing"]) => onChange({ ...document, staffing });
    return (
      <div className="structured-beo-part">
        <table className="doc-table priced-table" aria-label="Staff">
          <thead><tr><th><T id="structured-beo.staff.position">Position</T></th><th><T id="structured-beo.staff.count"># of staff</T></th><th><T id="structured-beo.staff.hours">Hours</T></th><th /></tr></thead>
          <tbody>
            {document.staffing.map((line, index) => (
              <Fragment key={line.id}>
                {tableRows([
                  text(`Position ${index + 1}`, line.position, (position) => setStaff(document.staffing.map((one, at) => (at === index ? { ...one, position } : one)))),
                  number(`Staff count for ${line.position}`, line.count, (count) => setStaff(document.staffing.map((one, at) => (at === index ? { ...one, count: Math.round(count) } : one)))),
                  number(`Hours for ${line.position}`, line.hours, (hours) => setStaff(document.staffing.map((one, at) => (at === index ? { ...one, hours } : one)))),
                ], noteOf({ key: beoLineKey.staff(line), name: line.position }),
                tools(line.position, index, document.staffing.length, (by) => setStaff(move(document.staffing, index, by)), () => setStaff(document.staffing.filter((_, at) => at !== index))))}
              </Fragment>
            ))}
          </tbody>
        </table>
        {open && (
          <Button variant="ghost" onClick={() => setStaff([...document.staffing, { id: newId("staff"), position: "Staff", hourlyRateCents: 0, hours: 0, count: 1 }])}>
            <Plus size={14} aria-hidden /><T id="structured-beo.staff.add">Add staff line</T>
          </Button>
        )}
      </div>
    );
  }

  const setSetup = (rentals: StructuredDocument["rentals"]) => onChange({ ...document, rentals });
  return (
    <div className="structured-beo-part">
      <table className="doc-table priced-table" aria-label="Setup / decor">
        <thead><tr><th><T id="structured-beo.setup.item">Item</T></th><th><T id="structured-beo.setup.qty">Qty</T></th><th><T id="structured-beo.setup.details">Details</T></th><th /></tr></thead>
        <tbody>
          {document.rentals.map((line, index) => (
            <Fragment key={line.id}>
              {tableRows([
                text(`Setup item ${index + 1}`, line.item, (item) => setSetup(document.rentals.map((one, at) => (at === index ? { ...one, item } : one)))),
                number(`Quantity of ${line.item}`, line.quantity, (quantity) => setSetup(document.rentals.map((one, at) => (at === index ? { ...one, quantity } : one)))),
                text(`Details for ${line.item}`, line.details, (details) => setSetup(document.rentals.map((one, at) => (at === index ? { ...one, details } : one))), 500),
              ], noteOf({ key: beoLineKey.setup(line), name: line.item }),
              tools(line.item, index, document.rentals.length, (by) => setSetup(move(document.rentals, index, by)), () => setSetup(document.rentals.filter((_, at) => at !== index))))}
            </Fragment>
          ))}
        </tbody>
      </table>
      {open && (
        <Button variant="ghost" onClick={() => setSetup([...document.rentals, { id: newId("setup"), itemId: null, item: "New item", details: "", category: "", unitPriceCents: 0, quantity: 1, source: "manual", generatedQuantity: null, associatedFrom: [] }])}>
          <Plus size={14} aria-hidden /><T id="structured-beo.setup.add">Add setup item</T>
        </Button>
      )}
    </div>
  );
}

// --- Timeline (FLOW-615) -----------------------------------------------------------------

// The event's timeline (FLOW-126), edited here and nowhere else: each row saves
// to the event when it is left, like the Event summary's fields, and the BEO's
// Schedule is built from it. A new row is saved once it has a time and what
// happens. An event with no timeline yet offers the rows the BEO was built with
// (the proposal's schedule).

type RowDraft = { key: string; entryId: string | null; date: string; startTime: string; activity: string; notes: string };

const minutes = (time: string) => { const [h, m] = time.split(":").map(Number); return h * 60 + m; };
const clockOf = (total: number) => {
  const value = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
};
const draftOfEntry = (entry: TimelineEntry): RowDraft => ({ key: entry.id, entryId: entry.id, date: entry.date, startTime: entry.startTime, activity: entry.activity, notes: entry.notes });
const whoInputOf = (who: TimelineWho | null): TimelineWhoInput | null =>
  !who ? null : who.type === "staff" ? { type: "staff", userId: who.id } : who.type === "vendor" ? { type: "vendor", vendorId: who.id } : { type: "role", label: who.label };

function TimelineEditor({ eventId, stored, editable, onSaved, onError }: {
  eventId: string;
  stored: BeoTimelineRow[];
  editable: boolean;
  onSaved: (rows: BeoTimelineRow[]) => void;
  onError: (message: string) => void;
}) {
  const [timeline, setTimeline] = useState<EventTimeline | null>(null);
  const [drafts, setDrafts] = useState<RowDraft[]>([]);
  const [busy, setBusy] = useState(false);
  // A time box reports its value as it is left, so a row is saved once that
  // change is in.
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const show = useCallback((next: EventTimeline) => {
    setTimeline(next);
    setDrafts((current) => [
      ...next.days.flatMap((day) => day.entries.map(draftOfEntry)),
      ...current.filter((row) => !row.entryId),
    ]);
  }, []);
  useEffect(() => {
    let live = true;
    eventTimelineApi.get(eventId).then((loaded) => { if (live) show(loaded); }).catch((cause: Error) => { if (live) onError(cause.message); });
    return () => { live = false; };
  }, [eventId, show, onError]);
  if (!timeline) return <LoadingSkeleton />;

  const entries = new Map(timeline.days.flatMap((day) => day.entries).map((entry) => [entry.id, entry]));
  const eventDay = timeline.days.find((day) => day.isEventDay)?.date ?? timeline.days[0]?.date ?? "";
  const manyDays = new Set(drafts.map((row) => row.date)).size > 1;
  const run = async (action: () => Promise<EventTimeline>) => {
    setBusy(true);
    try {
      const next = await action();
      show(next);
      onSaved(beoTimelineRows(next.days));
      onError("");
    } catch (cause) {
      onError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const update = (key: string, change: Partial<RowDraft>) => setDrafts((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  // Saves a row when it was left with a change: a new row once it has a time
  // and what happens; an edited time keeps the entry's length.
  const commit = (row: RowDraft) => {
    if (!row.startTime || !row.activity.trim()) return;
    const entry = row.entryId ? entries.get(row.entryId) : undefined;
    if (!entry) {
      void run(async () => {
        const next = await eventTimelineApi.add(eventId, {
          kind: "event", date: row.date || eventDay, startTime: row.startTime, endTime: clockOf(minutes(row.startTime) + 30),
          activity: row.activity.trim(), who: null, where: "", notes: row.notes.trim(), source: null,
        });
        setDrafts((current) => current.filter((one) => one.key !== row.key));
        return next;
      });
      return;
    }
    if (entry.startTime === row.startTime && entry.activity === row.activity.trim() && entry.notes === row.notes.trim()) return;
    const length = (minutes(entry.endTime) - minutes(entry.startTime) + 1440) % 1440 || 30;
    void run(() => eventTimelineApi.update(eventId, entry.id, {
      kind: entry.kind, date: entry.date, startTime: row.startTime, endTime: clockOf(minutes(row.startTime) + length),
      activity: row.activity.trim(), who: whoInputOf(entry.who), where: entry.where, notes: row.notes.trim(), source: null,
    }));
  };
  const remove = (row: RowDraft) => {
    if (!row.entryId) return setDrafts((current) => current.filter((one) => one.key !== row.key));
    void run(() => eventTimelineApi.archive(eventId, row.entryId!));
  };
  // The rows the BEO was built with, added to the event's timeline.
  const fromBuilt = stored.filter((row) => !entries.has(row.id));
  const addBuilt = () => void run(async () => {
    let next = timeline;
    for (const row of fromBuilt) {
      const startTime = parseTimeText(row.time);
      if (!startTime || !row.what.trim()) continue;
      next = await eventTimelineApi.add(eventId, {
        kind: "event", date: eventDay, startTime, endTime: clockOf(minutes(startTime) + 30),
        activity: row.what.trim().slice(0, 500), who: null, where: "", notes: row.who.trim().slice(0, 300), source: null,
      });
    }
    return next;
  });
  const disabled = !editable || busy;

  return (
    <div className="structured-beo-timeline">
      {entries.size === 0 && fromBuilt.length > 0 && (
        <div className="structured-beo-timeline-built">
          <p className="muted"><T id="structured-beo.timeline.from-proposal">The proposal's schedule, not on the event's timeline yet:</T></p>
          <ul>{fromBuilt.map((row) => <li key={row.id}>{[row.time, row.what, row.who].filter(Boolean).join(" · ")}</li>)}</ul>
          <Button variant="outline" disabled={disabled} onClick={addBuilt}><T id="structured-beo.timeline.add-built">Add these to the timeline</T></Button>
        </div>
      )}
      {drafts.length === 0 && fromBuilt.length === 0 && <p className="doc-card-hint"><T id="structured-beo.timeline.none">No timeline rows yet.</T></p>}
      {drafts.length > 0 && (
        <table className="doc-table structured-beo-timeline-table" aria-label="Timeline">
          <thead>
            <tr>
              <th scope="col"><T id="structured-beo.timeline.time">Time</T></th>
              <th scope="col"><T id="structured-beo.timeline.what">What happens</T></th>
              <th scope="col"><T id="structured-beo.timeline.who">Who / notes</T></th>
              <th scope="col"><span className="sr-only"><T id="structured-beo.timeline.actions">Actions</T></span></th>
            </tr>
          </thead>
          <tbody>
            {drafts.map((row, index) => {
              const entry = row.entryId ? entries.get(row.entryId) : undefined;
              const who = entry ? timelineWhoLabel(entry.who) : "";
              return (
                <tr key={row.key} onBlur={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                  setTimeout(() => { const latest = draftsRef.current.find((one) => one.key === row.key); if (latest) commit(latest); }, 0);
                }}>
                  <td>
                    {manyDays && <small className="muted structured-beo-timeline-date">{formatBusinessDate(row.date || eventDay)}</small>}
                    <TimeInput aria-label={`Time for timeline row ${index + 1}`} value={row.startTime} disabled={disabled}
                      onChange={(event) => update(row.key, { startTime: event.target.value })} />
                  </td>
                  <td><input aria-label={`What happens in timeline row ${index + 1}`} value={row.activity} maxLength={500} disabled={disabled} onChange={(event) => update(row.key, { activity: event.target.value })} /></td>
                  <td>
                    <span className="structured-beo-timeline-who">
                      {who && <small className="structured-beo-who-chip">{who}</small>}
                      <input aria-label={`Who or notes for timeline row ${index + 1}`} value={row.notes} maxLength={300} disabled={disabled} onChange={(event) => update(row.key, { notes: event.target.value })} />
                    </span>
                  </td>
                  <td>
                    <Button variant="destructive-ghost" size="icon" aria-label={`Remove timeline row ${index + 1}`} disabled={disabled} onClick={() => remove(row)}><X size={14} aria-hidden /></Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <Button variant="ghost" disabled={disabled || drafts.length >= 100}
        onClick={() => setDrafts((current) => [...current, { key: newId("timeline"), entryId: null, date: eventDay, startTime: "", activity: "", notes: "" }])}>
        <Plus size={14} aria-hidden /><T id="structured-beo.timeline.add">Add timeline row</T>
      </Button>
    </div>
  );
}
