import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useBlocker } from "react-router-dom";
import { ArrowDown, ArrowLeft, ArrowUp, EyeOff, Lock, MoreHorizontal, Plus, Star, Trash2, X } from "lucide-react";
import type { BeoContent, BeoOwnText, BeoView } from "../../../shared/beo";
import type { FlowEvent } from "../../../shared/core-records";
import { blockTitle, type BeoTemplate, type BlockOf, type PublishedTemplate, type TemplateBlock } from "../../../shared/document-template";
import { timelineWhoLabel, type EventTimeline, type TimelineEntry, type TimelineWho, type TimelineWhoInput } from "../../../shared/event-timeline";
import {
  BEO_LINE_NOTE_MAX,
  beoLineKey,
  beoPartLabels,
  drinkLineKeys,
  droppedLineNotes,
  pruneLineNotes,
  type StructuredBeo,
} from "../../../shared/structured-beo";
import {
  beoCustomEmpty, beoEditorSections, beoOptional, beoOwnText, beoSectionPrints, isOptionalSection, withBeoOptional, withEventRecords, withOwnText, type BeoEditorKey, type BeoEditorSection,
} from "../../../shared/beo-document";
import { dishKey, packageKey, recordsOf } from "../../../shared/beo-servings";
import { mayEditKitchenMenu } from "../../../shared/policy";
import { beoPartsSchema, type BeoParts, type BeoProposalPart, type BeoTimelineRow, type CustomSection, type DrinkPackageCopy, type StructuredDocument } from "../../../shared/structured-document";
import { formatBusinessDate, formatBusinessDateTime, formatBusinessTime, parseTimeText } from "../../../shared/time";
import { useCancelEditing } from "../../app/cancel-editing";
import { Plural, T, useCopy } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { useNavigate } from "../../app/use-navigate";
import { Button, ConfirmationDialog, ErrorText, LoadingSkeleton } from "../../components/shared";
import { AutoGrowTextarea } from "../../components/shared/auto-grow-textarea";
import { Dialog } from "../../components/shared/dialog";
import { TimeInput } from "../../components/shared/time-input";
import { usePhone } from "../../components/shared/use-phone";
import { eventTimelineApi } from "../../services/event-timeline";
import { uploadPhoto } from "../../services/photos";
import { preparationApi } from "../../services/preparation";
import { beoApi } from "../../services/beo";
import { DownloadMenu } from "../documents/export/download-menu";
import type { ExportFormat } from "../documents/export/file-names";
import type { DocImage } from "../../../shared/doc-model";
import { changedDocument, keepingPlaces } from "../documents/layout-mode/host";
import { useDocumentHistory } from "../documents/layout-mode/history";
import { LayoutMode, ModeSwitch, useEditorMode } from "../documents/layout-mode/layout-mode";
import { DocumentPreview } from "../documents/render/document-preview";
import { buildProposalModel, renderValues } from "../../../shared/proposal-model";
import { loadPictures, renderInputOf } from "../documents/render/structured-files";
import { CustomSections, FieldsEditor, PhotosEditor, type BlockProps } from "../sales/structured-editor/structured-editor";
import {
  Chip, ColorKey, EditLockNotice, EditorCard, EditorToolbar, PhoneAdd, PhoneBar, PhoneChips, PhoneHeader, PhoneRow, PhoneRowsHead, RowSheet, SectionsRail,
  SheetActions, SheetField, useEditLock, type ColorKeyEntry, type PhoneChip, type RailItem,
} from "../sales/structured-editor/editor-chrome";
import { SectionFolds, useSectionError } from "../sales/structured-editor/section-folds";
import { NumberInput } from "../sales/structured-editor/priced-sections";
import { RichView } from "../sales/structured-editor/rich-view";
import { AddSection } from "./add-section";
import { BeoAreaList, BeoCleanup } from "./beo-areas";
import { downloadBeo } from "./beo-document";
import { GuestRestrictionsBlock } from "../common/guest-restrictions";
import { EventContacts, EventDrinks, EventMenu, EventStaff, Tbd } from "./beo-event-parts";
import { BeoPullSections } from "./beo-pull-sections";
import { RentalDivisionRows, RunOfShowRows } from "./beo-row-lists";
import { canRemove, sectionOfCard, withAdded, withRemoved, type AddedSection } from "./section-places";
import { BeoTemplateChoice } from "./template-choice";
import { ServingsBox, servingsFor, ServingsHead, servingsNow, ServingsRate, type Servings } from "./beo-servings";
import "../sales/structured-editor/structured-editor.css";
import "./event-beo.css";
import "./structured-beo.css";

// The BEO editor, the one every BEO opens in, in the proposal editor's look
// (editor-chrome.css): one header block, soft section cards with a kind bar and
// a state chip, compact rows. Never a price. Three kinds of values:
// - What the event holds. Fields and the timeline save to the event as they are
//   left, and the pull lists' sections as they are changed. On a BEO that shows
//   its event's records, the menu, drinks, staff, contacts and pull list lines
//   are read-only here.
// - What a proposal gave: Menu, Drinks, Staff and Setup of a BEO built from one,
//   read-only until Override. A newer proposal version shows "Proposal changed"
//   and Review changes applies it (overrides kept).
// - The BEO's own: custom sections, photos, notes, servings, key moments and
//   times, Run of the Show and the Rental Division List, kept with Save; and
//   its areas and checklist, saved as they are changed. Run of the Show, the
//   Rental Division List and custom sections are on a BEO once someone adds them.
// Every section is here to be filled in; one with nothing in it reads "Not
// printing" until it has something (beoSectionPrints).

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const move = <Item,>(list: Item[], index: number, by: number) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item);
  return next;
};
const partsOf = (document: StructuredDocument): BeoParts => document.beo ?? beoPartsSchema.parse({});
// `view` is the BEO as the rest of the app reads it: it changes when something on
// the BEO or its event does, here or elsewhere.
export function StructuredBeoEditor({ event, view, onView }: { event: FlowEvent; view: BeoView; onView: (view: BeoView) => void }) {
  const eventId = event.id;
  const navigate = useNavigate();
  const [data, setData] = useState<StructuredBeo | null>(null);
  const [document, setDocument] = useState<StructuredDocument | null>(null);
  // Every template version the BEO had while it was open here: Undo can go back to one.
  const [templates, setTemplates] = useState<Record<string, PublishedTemplate>>({});
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const [mode, setMode] = useEditorMode();
  const [reviewing, setReviewing] = useState(false);
  // Review changes: the BEO as the re-sync makes it, worked out when the review opens.
  const [resynced, setResynced] = useState<StructuredDocument | null>(null);
  const [pictureUrls, setPictureUrls] = useState<Record<string, string>>({});
  const [pictures, setPictures] = useState<Map<string, DocImage>>(new Map());
  const dirtyRef = useRef(false);
  // Counts the reads and saves, so an answer that a later one overtook is dropped.
  const turn = useRef(0);

  const load = useCallback((loaded: StructuredBeo) => {
    turn.current += 1;
    setData(loaded);
    setDocument(loaded.context.document);
    setTemplates((current) => ({ ...current, [loaded.context.template.id]: loaded.context.template }));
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
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirtyRef.current && currentLocation.pathname !== nextLocation.pathname);

  // One editor at a time; anyone else reads it until Take over.
  const canEdit = Boolean(data?.canEdit);
  const { lock, mine, takeOver } = useEditLock(
    (takeOver) => beoApi.editLock(eventId, takeOver),
    () => beoApi.releaseEditLock(eventId),
    canEdit,
  );

  const editable = Boolean(canEdit && mine && document && !saving);
  // Escape: from the preview back to the editor, from the editor to the BEO.
  useCancelEditing(editable && view.id ? () => (preview ? setPreview(false) : navigate(`/events/${eventId}/beo/${view.id}`)) : null);
  // Undo keeps what the event has now: only the BEO's own work goes back.
  const history = useDocumentHistory(document, (next) => {
    setDocument(next);
    dirtyRef.current = true;
    setDirty(true);
  }, withEventRecords);
  const change = (next: StructuredDocument, step = "content") => history.change(document ? keepingPlaces(document, next) : next, step);
  const setParts = (next: Partial<BeoParts>) => document && change({ ...document, beo: { ...partsOf(document), ...next } });
  const setOwn = (next: Partial<BeoOwnText>) => document && change(withOwnText(document, next));
  // The BEO as it is now. With unsaved work here, only the event's records and
  // what saves as it is changed (areas, checklist) are taken from it.
  const refresh = useCallback(async () => {
    const at = (turn.current += 1);
    const latest = await beoApi.structured(eventId);
    if (at !== turn.current) return;
    if (!dirtyRef.current) return load(latest);
    const { values, guestCount, eventTitle, pictures } = latest.context;
    setData((current) => current && { ...current, context: { ...current.context, values, guestCount, eventTitle } });
    setDocument((current) => current && withEventRecords(current, latest.context.document));
    setPictureUrls((current) => ({ ...current, ...pictures }));
  }, [eventId, load]);
  const refreshNow = useCallback(() => void refresh().catch((cause: Error) => setError(cause.message)), [refresh]);
  // The card last worked in, which a new section goes after.
  const workedIn = useRef<string | null>(null);
  const seen = useRef(view);
  useEffect(() => {
    if (seen.current === view) return;
    seen.current = view;
    refreshNow();
  }, [view, refreshNow]);

  const lockedHint = useCopy("structured-beo.locked.label", "Locked text · edited only in Company Settings › Company › Templates");
  const context = useMemo(() => data && { ...data.context, template: (document && templates[document.templateVersionId]) ?? data.context.template }, [data, document, templates]);
  const input = useMemo(() => (context && document ? renderInputOf(context, document, pictures) : null), [context, document, pictures]);
  const model = useMemo(() => (preview && input ? buildProposalModel(input) : null), [preview, input]);
  // One column on a phone, with section chips and a bottom bar.
  const phone = usePhone();

  const exportFile = async (format: ExportFormat) => {
    if (input) await downloadBeo(input, format);
  };
  const save = async () => {
    if (!data || !document) return;
    setSaving(true);
    setError("");
    turn.current += 1;
    try {
      load(await beoApi.saveStructured(eventId, { revision: data.revision, document }));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  // Review changes: the changes listed, with the line notes the re-sync
  // drops, then the newer version applied here (overridden parts, the
  // timeline, custom sections and the notes of lines still there kept), saved
  // with Save.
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
  if (!data || !document || !context) return <LoadingSkeleton />;
  const parts = partsOf(document);

  if (preview && phone)
    // The whole screen, with a back arrow; Download is here on a phone.
    return (
      <div className="structured-preview structured-preview--phone">
        <div className="structured-preview-bar">
          <Button variant="ghost" size="icon" aria-label="Back to Editor" onClick={() => setPreview(false)}><ArrowLeft size={18} aria-hidden /></Button>
          <strong className="structured-preview-title"><T id="structured-beo.head.preview">Preview</T></strong>
          <span className="structured-preview-actions">
            <DownloadMenu label={`${context.eventTitle} BEO`} onDownload={exportFile} />
          </span>
        </div>
        <DocumentPreview model={model} />
      </div>
    );
  if (preview)
    return (
      <div className="structured-preview">
        <div className="structured-preview-bar">
          <Button variant="outline" onClick={() => setPreview(false)}><ArrowLeft size={14} aria-hidden /><T id="structured-beo.preview.back">Back to Editor</T></Button>
          <span className="muted"><T id="structured-beo.preview.note">Preview: exactly what the PDF contains.</T></span>
        </div>
        <DocumentPreview model={model} />
      </div>
    );

  const props: Omit<BlockProps, "block"> = {
    context, document, editable, onChange: change, onError: setError, onEventSaved: refresh,
    pictureUrls, onPictures: (more) => setPictureUrls((current) => ({ ...current, ...more })), customAllowed: true,
  };
  // The fields as they print.
  const values = renderValues(context);
  const inColor = Boolean(context.template.content.style.colors);
  const sections = beoEditorSections(context.template.content.blocks, document, values, { inColor });
  const overriddenNote = <T id="structured-beo.rail.overridden">Overridden</T>;
  const rail: RailItem[] = sections.map(({ key }) => {
    const { kind } = originOf(key, parts);
    return { id: key, href: `#beo-${key}`, label: sectionLabels[key], custom: key === "custom", kind, note: kind === "overridden" ? overriddenNote : undefined };
  });
  const proposalChanged = data.proposalChanged;
  const dropped = reviewing && resynced ? droppedLineNotes(document, resynced) : [];
  const recipeNotes = data.recipeNotes;
  // Someone else has it open, or no right to edit: the values read as plain text.
  const readOnly = !canEdit || lock.status === "held" || lock.status === "lost" || lock.status === "refused";
  const builtFrom = parts.builtFrom && (
    <Chip kind="proposal">
      <T id="structured-beo.head.built-from" values={{ version: parts.builtFrom.versionNumber, title: context.proposalTitle }}>{"Built From Proposal v{version}"}</T>
    </Chip>
  );
  const lockNotice = (
    <EditLockNotice lock={lock} onTakeOver={async () => { await takeOver(); refreshNow(); }}
      held={(values) => <T id="structured-beo.lock.held" values={values}>{"{name} is editing this BEO (since {since}). You're viewing it read-only."}</T>}
      lost={(values) => <T id="structured-beo.lock.lost" values={values}>{"{name} took over editing. You can't save your changes here now."}</T>} />
  );
  const notices = (
    <>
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
            <ul className="structured-beo-chips" aria-label="What Changed">
              {proposalChanged.changes.map((one) => <li key={one.key} className="pill doc-chip structured-kind-proposal">{changeText(one)}</li>)}
            </ul>
          </div>
          {data.canEdit && <Button variant="outline" className="doc-strip-end" disabled={!editable} onClick={() => void review()}><T id="structured-beo.proposal-changed.review">Review Changes</T></Button>}
        </div>
      )}
    </>
  );
  const canvas = (
    <div className="structured-editor-blocks structured-beo-page" role="region" aria-label="BEO Document"
      onFocusCapture={({ target }) => { workedIn.current = target.closest("[id^='custom-'], [id^='beo-']")?.id ?? null; }}>
      <LockedHeader blocks={context.template.content.blocks} document={document} values={values} pictures={pictureUrls} hint={lockedHint} />
      {sections.map((section) => (
        <BeoSectionView key={section.key} section={section} values={values} props={props} parts={parts} setParts={setParts} setOwn={setOwn} event={event}
          onTimeline={refreshNow} onRemove={() => { const id = input && sectionOfCard(input, `beo-${section.key}`); if (id) removeSection(id); }} recipeNotes={recipeNotes} live={{ canCheckOff: view.canCheckOff, onView, onPhotos: refreshNow }} />
      ))}
    </div>
  );
  // A section added after `after`, and the ids of the section and of its card.
  const add = (section: AddedSection, after: string | null) => {
    const made = withAdded(input!, section, after);
    change(made.document, "sections");
    return { id: made.id, card: section === "custom" ? made.id.replace(":", "-") : `beo-${section}` };
  };
  const removeSection = (id: string) => change(withRemoved(input!, id), "sections");
  const addSection = !readOnly && input && (
    <AddSection document={document} editable={editable} onAdd={(section) => add(section, sectionOfCard(input, workedIn.current)).card} />
  );
  const modeSwitch = <ModeSwitch mode={mode} onChange={setMode} />;
  const changeTemplate = (next: StructuredDocument, chosen: BeoTemplate) => {
    setTemplates((current) => ({ ...current, [chosen.template.id]: chosen.template }));
    setPictureUrls((current) => ({ ...current, ...chosen.pictures }));
    history.change(next, "template");
  };
  const templateChoice = data.canEdit && input && (
    <BeoTemplateChoice eventId={eventId} now={context.template} input={input} editable={editable} onChange={changeTemplate} onError={setError} />
  );
  const pages = mode === "layout" && input && (
    <LayoutMode host={{
      input, of: "document", editable, history: history.controls, eventId,
      footer: ({ section, choose }) => !readOnly && <AddSection document={document} editable={editable} onAdd={(added) => { const { id, card } = add(added, section); choose(id); return card; }} />,
      removal: { can: canRemove, remove: removeSection },
      onChange: (made, step) => { if (history.now.current) history.change(changedDocument(history.now.current, made), step); },
      upload: async (file) => { const { id, urls } = await uploadPhoto(file, { area: "marketing", eventId, label: "" }); return { id, url: urls.display ?? urls.thumb }; },
      onPictures: (more) => setPictureUrls((current) => ({ ...current, ...more })),
    }} />
  );
  const reviewDialog = (
    <Dialog open={reviewing} onClose={() => setReviewing(false)} size="md"
      title={<T id="structured-beo.review.title" values={{ version: proposalChanged?.versionNumber ?? "" }}>{"Changes in Proposal v{version}"}</T>}
      actions={
        <>
          <Button variant="outline" onClick={() => setReviewing(false)}><T id="structured-beo.review.cancel">Cancel</T></Button>
          <Button disabled={!resynced} onClick={apply}><T id="structured-beo.review.apply">Apply Changes</T></Button>
        </>
      }>
      <ul className="structured-beo-review" aria-label="Proposal Changes">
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
          <ul className="structured-beo-review" aria-label="Notes That Will Be Dropped">
            {dropped.map((one) => <li key={one.key}><strong>{one.name}</strong>{": "}<em className="structured-beo-note-text">{one.note}</em></li>)}
          </ul>
        </>
      )}
      <p className="muted"><T id="structured-beo.review.keeps">The timeline, kitchen notes, custom sections, photos and the notes of lines still there stay as they are.</T></p>
    </Dialog>
  );
  const leave = (
    <ConfirmationDialog open={blocker.state === "blocked"} onClose={() => blocker.reset?.()}
      title={<T id="structured-beo.leave.title">Leave without saving?</T>}
      confirmLabel={<T id="structured-beo.leave.confirm">Leave</T>}
      onConfirm={() => blocker.proceed?.()}>
      <T id="structured-beo.leave.body">Your changes to this BEO aren't saved.</T>
    </ConfirmationDialog>
  );
  const readOnlyState = canEdit && !mine && lock.status !== "pending";
  const chips = beoChips(sections, document.customSections);

  if (phone)
    // The BEO's name with Built from, the section chips, then the sections; a
    // bar fixed to the bottom with the state of the work, Preview and Save (the
    // same parts as the proposal editor's).
    return (
      <div className={`structured-editor structured-beo structured-editor--phone${readOnly ? " is-read-only" : ""}`}>
        <PageGrid pageKey="beo.structured">
          <Block id="head" name="Editor Bar" h={4}>
            <PhoneHeader label={<T id="structured-beo.phone.label">BEO · Editing</T>} title={context.eventTitle}>
              {builtFrom}
              {templateChoice}
            </PhoneHeader>
            {lockNotice}
            <ErrorText message={error} />
          </Block>
          <Block id="notices" name="Proposal Changed" h={6}>{notices}</Block>
          <Block id="sections" name="BEO Sections" h={40}>
            {modeSwitch}
            {pages || (
              <SectionFolds page="beo.structured" sections={["beo-locked", ...sections.map(({ key }) => `beo-${key}`)]} chips={chips}>
                <PhoneChips chips={chips} />
                {canvas}
                {addSection}
              </SectionFolds>
            )}
          </Block>
        </PageGrid>
        <PhoneBar start={(
          <strong>
            {readOnlyState ? <T id="structured-beo.head.read-only">Read-only</T>
              : dirty ? <T id="structured-beo.phone.unsaved">Unsaved changes</T> : <T id="structured-beo.head.saved">No unsaved changes</T>}
          </strong>
        )}>
          <Button variant="outline" onClick={() => setPreview(true)}><T id="structured-beo.head.preview">Preview</T></Button>
          {data.canEdit && (
            <Button shortcut="save" disabled={!editable || !dirty} onClick={() => void save()} data-usage="beo.save">
              {saving ? <T id="structured-beo.head.saving">Saving…</T> : <T id="structured-beo.head.save-beo">Save</T>}
            </Button>
          )}
        </PhoneBar>
        {reviewDialog}
        {leave}
      </div>
    );
  return (
    <div className={`structured-editor structured-beo${readOnly ? " is-read-only" : ""}`}>
      <PageGrid pageKey="beo.structured">
        <Block id="head" name="Editor Bar" h={4}>
          {/* One header block: the title and Built from, then the actions
              with the save state. */}
          <EditorToolbar stacked
            crumbs={
              <nav aria-label="BEO" className="structured-editor-crumbs structured-beo-title">
                <T id="structured-beo.head.crumb">BEO</T>{" › "}
                {context.eventTitle}
              </nav>
            }
            badges={builtFrom}
            view={<>{modeSwitch}{templateChoice}</>}
            state={readOnlyState
              ? <T id="structured-beo.head.read-only">Read-only</T>
              : dirty ? <T id="structured-beo.phone.unsaved">Unsaved changes</T> : <T id="structured-beo.head.saved">No unsaved changes</T>}
            actions={
              <>
                <Button variant="outline" onClick={() => setPreview(true)}><T id="structured-beo.head.preview">Preview</T></Button>
                <DownloadMenu label={`${context.eventTitle} BEO`} onDownload={exportFile} />
                {data.canEdit && (
                  <Button shortcut="save" disabled={!editable || !dirty} onClick={() => void save()} data-usage="beo.save">
                    {saving ? <T id="structured-beo.head.saving">Saving…</T> : <T id="structured-beo.head.save-beo">Save</T>}
                  </Button>
                )}
              </>
            }
          />
          {lockNotice}
          <ErrorText message={error} />
        </Block>
        <Block id="notices" name="Proposal Changed" h={6}>{notices}</Block>
        <Block id="sections" name="BEO Sections" h={40}>
          {pages || <>
            <ColorKey entries={beoKey} />
            <div className="structured-editor-body">
              <SectionsRail items={rail} sections={document.customSections} editable={editable}
                onSections={(customSections) => change({ ...document, customSections })} footer={addSection} />
              {canvas}
            </div>
          </>}
        </Block>
      </PageGrid>
      {reviewDialog}
      {leave}
    </div>
  );
}

// The notice's words for one change, e.g. "Guests 120 → 135".
const changeText = (one: { key: string; label: string; from: string; to: string }) =>
  one.key === "guests" ? `${one.label} ${one.from || "—"} → ${one.to || "—"}` : one.label;
const partOfChange: Record<string, BeoProposalPart> = { menu: "menu", drinks: "drinks", staff: "staff", setup: "setup" };

// In the proposal editor's order and words (locked, field, the
// event's sections, custom, photos); Overridden is the BEO's own. The
// event's sections are named as the BEO template builder names them.
const beoKey: ColorKeyEntry[] = [
  { kind: "locked", label: <T id="structured-beo.key.locked">Locked Text</T> },
  { kind: "fields", label: <T id="structured-beo.key.field">Field</T> },
  { kind: "proposal", label: <T id="structured-beo.key.proposal">Section From the Event</T> },
  { kind: "overridden", label: <T id="structured-beo.key.overridden">Overridden</T> },
  { kind: "custom", label: <T id="structured-beo.key.custom">Custom Section</T> },
  { kind: "photos", label: <T id="structured-beo.key.photos">Photos</T> },
];

// --- The sections -----------------------------------------------------

const sectionLabels: Record<BeoEditorKey, ReactNode> = {
  restrictions: <T id="structured-beo.section.restrictions">Guest Restrictions</T>,
  summary: <T id="structured-beo.section.summary">Event Summary</T>,
  menu: <T id="structured-beo.section.menu">Food</T>,
  drinks: <T id="structured-beo.section.drinks">Drinks</T>,
  staff: <T id="structured-beo.section.staff">Staff</T>,
  setup: <T id="structured-beo.section.setup">Setup and Decor List</T>,
  cleanup: <T id="structured-beo.section.cleanup">Cleanup Checklist</T>,
  timeline: <T id="structured-beo.section.timeline">Schedule</T>,
  run_of_show: <T id="structured-beo.section.run-of-show">Run of the Show</T>,
  layout: <T id="structured-beo.section.layout">Layout</T>,
  pull_lists: <T id="structured-beo.section.pull-lists">Pull List</T>,
  rental_division: <T id="structured-beo.section.rental-division">Rental Division List</T>,
  photos: <T id="structured-beo.section.photos">Photos of the Space</T>,
  custom: <T id="structured-beo.section.custom">Custom Sections</T>,
  notes: <T id="structured-beo.section.notes">Additional Notes</T>,
};
const sectionNames: Record<BeoEditorKey, string> = {
  restrictions: "Guest Restrictions", summary: "Event Summary", menu: "Food", drinks: "Drinks", staff: "Staff", setup: "Setup and Decor List", cleanup: "Cleanup Checklist",
  timeline: "Schedule", run_of_show: "Run of the Show", layout: "Layout", pull_lists: "Pull List", rental_division: "Rental Division List", photos: "Photos of the Space",
  custom: "Custom Sections", notes: "Additional Notes",
};

// Where a section's contents come from: its color, and the chip at its card's
// top right. Menu, Drinks, Staff and Setup are the proposal's on a BEO built
// from one, until they are overridden; otherwise Menu, Drinks and Staff are the
// event's, and Setup is written here.
const proposalSections: Partial<Record<BeoEditorKey, BeoProposalPart>> = { menu: "menu", drinks: "drinks", staff: "staff", setup: "setup" };
function originOf(key: BeoEditorKey, parts: BeoParts): { kind: string; chip: ReactNode; part?: BeoProposalPart } {
  const part = parts.content && !parts.builtFrom ? undefined : proposalSections[key];
  if (part) return parts.overridden.includes(part)
    ? { part, kind: "overridden", chip: <T id="structured-beo.part.overridden">Overridden</T> }
    : { part, kind: "proposal", chip: <T id="structured-beo.part.from-proposal">From the Proposal</T> };
  switch (key) {
    case "restrictions": case "menu": case "drinks": case "staff": case "pull_lists": return { kind: "proposal", chip: <T id="structured-beo.part.from-event">From the Event</T> };
    case "photos": return { kind: "photos", chip: <T id="structured-beo.tag.photos">Photos</T> };
    case "custom": return { kind: "custom", chip: <T id="structured-beo.tag.custom">Custom Section</T> };
    case "cleanup":
    case "layout":
    case "notes":
    case "rental_division":
    case "run_of_show":
    case "setup":
    case "summary":
    case "timeline":
    default: return { kind: "fields", chip: <T id="structured-beo.tag.field">Field</T> };
  }
}

// The phone's section chips: a shorter name where there is one, then each
// custom section by its own name.
const chipLabels: Partial<Record<BeoEditorKey, ReactNode>> = {
  summary: <T id="structured-beo.chip.summary">Summary</T>,
  setup: <T id="structured-beo.chip.setup">Setup</T>,
  cleanup: <T id="structured-beo.chip.cleanup">Cleanup</T>,
  photos: <T id="structured-beo.chip.photos">Photos</T>,
  notes: <T id="structured-beo.chip.notes">Notes</T>,
  restrictions: <T id="structured-beo.chip.restrictions">Restrictions</T>,
};
export function beoChips(sections: readonly BeoEditorSection[], custom: CustomSection[]): PhoneChip[] {
  return sections.flatMap(({ key }): PhoneChip[] => (key === "custom"
    ? custom.map((one) => ({ id: `custom-${one.id}`, label: one.title || <T id="structured-editor.rail.untitled">Untitled Section</T> }))
    : [{ id: `beo-${key}`, label: chipLabels[key] ?? sectionLabels[key] }]));
}

// On a section that isn't on the BEO as it stands.
function NotPrinting() {
  const hint = useCopy("structured-beo.not-printing.hint", "Left out of the BEO's pages, PDF and printout while there's nothing in it to print.");
  return <Chip tone="neutral" icon={<EyeOff size={11} aria-hidden />} title={hint}><T id="structured-beo.not-printing.label">Not Printing</T></Chip>;
}

function BeoSectionView({ section, values, props: given, parts, setParts, setOwn, event, onTimeline, onRemove, recipeNotes, live }: {
  section: BeoEditorSection;
  values: Partial<Record<string, string>>;
  props: Omit<BlockProps, "block">;
  parts: BeoParts;
  setParts: (next: Partial<BeoParts>) => void;
  setOwn: (next: Partial<BeoOwnText>) => void;
  event: FlowEvent;
  // The event's timeline or its pull lists' sections were changed here.
  onTimeline: () => void;
  // Takes the section off the BEO, for one that can go.
  onRemove: () => void;
  // Each recipe's BEO note, for "Use recipe note".
  recipeNotes: Record<string, string>;
  // What saves as it is changed answers with the BEO as it is now.
  live: { canCheckOff: boolean; onView: (view: BeoView) => void; onPhotos: () => void };
}) {
  const { key } = section;
  const props = { ...given, onError: useSectionError(`beo-${key}`, given.onError) };
  const { document, editable } = props;
  // On a phone each line is a row that opens a sheet.
  const phone = usePhone();
  // What only a template in color prints has its controls on a BEO made with one.
  const inColor = Boolean(props.context.template.content.style.colors);
  const servings = inColor ? servingsFor(document, editable, (typed) => setParts({ servings: typed })) : null;
  const { content } = parts;
  const { part, kind, chip } = originOf(key, parts);
  // Each custom section has its own mark.
  const marked = !section.prints && !(key === "custom" && document.customSections.length > 0);
  const card = (body: ReactNode, action?: ReactNode) => (
    <EditorCard id={`beo-${key}`} kind={kind} label={sectionNames[key]} title={sectionLabels[key]}
      className="structured-beo-section" aside={<><Chip kind={kind}>{chip}</Chip>{marked && <NotPrinting />}{action}</>}>
      {section.leftOut.length > 0 && (
        <p className="doc-card-hint"><T id="structured-beo.not-printing.names" values={{ names: section.leftOut.join(", ") }}>{"Not printing: {names}"}</T></p>
      )}
      {body}
    </EditorCard>
  );
  const areas = (of: "setup" | "layout", list: BeoContent["layout"]["areas"]) => (
    <BeoAreaList kind={of} event={event} areas={list} canEdit={editable} canAddActual={live.canCheckOff} onChange={live.onView} onPhotos={live.onPhotos} />
  );
  // Setup on a BEO that shows its event's records: what the team wrote, and its areas.
  const setup = content && (
    <>
      <OwnText label={<T id="structured-beo.setup.instructions">Setup Details</T>} aria="Setup Details" value={content.setupCleanup.setupDetails} max={20_000}
        editable={editable} onChange={(setupDetails) => setOwn({ setupDetails })} />
      {areas("setup", content.setupCleanup.areas)}
    </>
  );
  if (part) {
    const label = beoPartLabels[part];
    const overridden = kind === "overridden";
    const Part = phone ? PhoneProposalPart : ProposalPart;
    return card(
      <>
        <Part part={part} props={props} open={editable && overridden} parts={parts} setParts={setParts} recipeNotes={recipeNotes} servings={servings} />
        {part === "setup" && setup}
      </>,
      // A quiet link at the card's top right.
      editable && (overridden
        ? <button type="button" className="doc-text-button" aria-label={`Use the Proposal's ${label}`} onClick={() => setParts({ overridden: parts.overridden.filter((one) => one !== part) })}>
          <T id="structured-beo.part.use-proposal">Use the Proposal's (Next Re-Sync)</T>
        </button>
        : <button type="button" className="doc-text-button" aria-label={`Override ${label}`} onClick={() => setParts({ overridden: [...parts.overridden, part] })}>
          <T id="structured-beo.part.override">Override</T>
        </button>),
    );
  }
  const optional = beoOptional(document);
  const removeButton = editable && isOptionalSection(key) && (
    <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${sectionNames[key]}`} onClick={onRemove}><Trash2 size={14} aria-hidden /></Button>
  );
  switch (key) {
    // Entered on the event page; read here.
    case "restrictions": return card(parts.restrictions && <GuestRestrictionsBlock value={parts.restrictions} />);
    case "summary": return card(<SummarySection blocks={section.blocks} props={props} parts={parts} setParts={setParts} setOwn={setOwn} />);
    case "timeline": return card(
      <>
        <TimelineEditor eventId={event.id} stored={parts.timeline} full={parts.fromEvent} editable={editable} onSaved={onTimeline} onError={props.onError}
          keyMoments={inColor ? parts.keyMoments : null} onKeyMoments={(keyMoments) => setParts({ keyMoments })} />
        {inColor && (
          <OwnText label={<T id="structured-beo.timeline.post-event">Post Event</T>} aria="Post Event" value={parts.postEvent} max={2000}
            editable={editable} onChange={(postEvent) => setParts({ postEvent })} />
        )}
      </>,
    );
    case "photos": {
      const block = section.blocks.find((one) => one.kind === "photos");
      return card(<PhotosEditor {...props} block={block ?? { id: "photos", kind: "photos", heading: "", maxPhotos: 60, perRow: 3 }} />);
    }
    case "run_of_show": return optional && card(
      <RunOfShowRows rows={optional.runOfShow.rows} editable={editable} onChange={(rows) => props.onChange(withBeoOptional(document, { runOfShow: { enabled: true, rows } }))} />,
      removeButton,
    );
    case "rental_division": return optional && card(
      <RentalDivisionRows rows={optional.rentalDivision.rows} editable={editable} pullTables={(content ?? parts.facts)?.pullTables ?? []}
        onChange={(rows) => props.onChange(withBeoOptional(document, { rentalDivision: { enabled: true, rows } }))} />,
      removeButton,
    );
    case "custom": return card(<CustomSections {...props} priced={false}
      mark={(one) => beoCustomEmpty(one, values) && <NotPrinting />} />);
    case "menu":
    case "drinks":
    case "staff":
    case "setup":
    case "layout":
    case "pull_lists":
    case "cleanup":
    case "notes":
      break;
  }
  // The rest are the event's records and the BEO's own parts beside them.
  if (!content) return null;
  switch (key) {
    case "menu": return card(<EventMenu content={content} servings={servings} />);
    case "drinks": return card(<EventDrinks content={content} servings={servings} />);
    case "staff": return card(<EventStaff content={content} />);
    case "pull_lists": return card(<BeoPullSections eventId={event.id} content={content} editable={editable} onSaved={onTimeline} />);
    case "setup": return card(setup);
    case "cleanup": return card(<BeoCleanup eventId={event.id} sections={content.setupCleanup.cleanup} canEdit={editable} canCheckOff={live.canCheckOff} onChange={live.onView} />);
    case "layout": return card(
      <>
        {areas("layout", content.layout.areas)}
        {content.layout.loadInNotes && <p className="structured-beo-text"><T id="event-beo.event-beo-section.load-in" values={{ loadInNotes: content.layout.loadInNotes }}>{"Load-in: {loadInNotes}"}</T></p>}
        {content.layout.parkingNotes && <p className="structured-beo-text"><T id="event-beo.event-beo-section.parking" values={{ parkingNotes: content.layout.parkingNotes }}>{"Parking: {parkingNotes}"}</T></p>}
      </>,
    );
    case "notes": return card(
      <OwnText aria="Additional Notes" value={content.notes.additionalNotes} max={20_000} editable={editable} onChange={(additionalNotes) => setOwn({ additionalNotes })} />,
    );
  }
}

// A text of the BEO's own, as long as it needs to be.
function OwnText({ label, aria, value, max, editable, onChange }: {
  label?: ReactNode;
  aria: string;
  value: string;
  max: number;
  editable: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="form-field structured-beo-own">
      {label && <span>{label}</span>}
      <AutoGrowTextarea aria-label={aria} value={value} maxLength={max} disabled={!editable} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

// The Event summary: the event's fields the template has, then the BEO's own. On
// a BEO that shows its event's records, every detail it prints is here, the ones
// the template leaves out too.
type FieldKey = BlockOf<"fields">["fields"][number];
const summaryFields: FieldKey[] = ["clientName", "date", "time", "location", "guestCount", "eventType"];
function SummarySection({ blocks, props, parts, setParts, setOwn }: {
  blocks: TemplateBlock[];
  props: Omit<BlockProps, "block">;
  parts: BeoParts;
  setParts: (next: Partial<BeoParts>) => void;
  setOwn: (next: Partial<BeoOwnText>) => void;
}) {
  const { editable, document } = props;
  const { content } = parts;
  const inColor = Boolean(props.context.template.content.style.colors);
  // One form for them all: a field left saves the event's details together.
  const chosen = [...new Set(blocks.flatMap((block) => (block.kind === "fields" ? block.fields : [])))];
  const fields = [...chosen, ...(content ? summaryFields.filter((key) => !chosen.includes(key) && !(key === "time" && chosen.includes("duration"))) : [])];
  const fact = (label: ReactNode, value: ReactNode) => (
    <div className="structured-field">
      <dt>{label}</dt>
      <dd><span className="structured-field-readonly">{value || "—"}</span></dd>
    </div>
  );
  const own = content && beoOwnText(content);
  const times = (label: ReactNode, name: string, from: "setupStart" | "breakdownStart", to: "setupEnd" | "breakdownEnd") => own && (
    <div className="structured-field structured-field--wide">
      <dt>{label}</dt>
      <dd>
        <span className="info-item-inputs">
          {([[from, "From"], [to, "to"]] as const).map(([key, end]) => (
            <TimeInput key={key} aria-label={`${name} ${end}`} value={own[key]} disabled={!editable} onChange={(event) => setOwn({ [key]: event.target.value || null })} />
          ))}
        </span>
      </dd>
    </div>
  );
  return (
    <>
      {fields.length > 0 && <FieldsEditor of="event" {...props} block={{ id: "summary", kind: "fields", name: "", fields, groupBreaks: [], schedule: false }} />}
      <dl className="structured-fields">
        {inColor && recordsOf(document) && (
          <FoodReadyBy eventId={props.context.eventId} time={recordsOf(document)!.foodSetup.leavesKitchenTime} editable={editable} onSaved={props.onEventSaved} onError={props.onError} />
        )}
        {times(<T id="structured-beo.summary.set-up">Set Up</T>, "Set Up", "setupStart", "setupEnd")}
        {times(<T id="structured-beo.summary.breakdown">Breakdown</T>, "Breakdown", "breakdownStart", "breakdownEnd")}
        {content && (
          <>
            {fact(<T id="structured-beo.summary.crew-arrives">Crew Arrives</T>, content.summary.arrivalTime ? formatBusinessTime(content.summary.arrivalTime) : <Tbd />)}
            {fact(<T id="structured-beo.summary.service">Service</T>, [content.summary.serviceType, content.summary.foodServiceStyle].filter(Boolean).join(" · "))}
            {fact(<T id="structured-beo.summary.servings">Servings</T>, content.summary.servings ?? <Tbd />)}
            {fact(<T id="structured-beo.summary.dress-code">Dress Code</T>, content.summary.dressCode)}
            {fact(<T id="structured-beo.summary.salesperson">Salesperson</T>, content.summary.salesperson)}
          </>
        )}
        {(!content || content.summary.transportation.length > 0) && (
          <div className="structured-field">
            <dt><T id="structured-beo.summary.transportation">Transportation</T></dt>
            <dd><span className="structured-field-readonly">{parts.transportation || "—"} <small className="muted"><T id="structured-beo.summary.from-event">From the event</T></small></span></dd>
          </div>
        )}
        <div className="structured-field">
          <dt><T id="structured-beo.summary.components">Components</T></dt>
          <dd><input aria-label="Components" value={parts.components} maxLength={500} disabled={!editable} onChange={(event) => setParts({ components: event.target.value })} /></dd>
        </div>
      </dl>
      {content && (
        <>
          <OwnText label={<T id="structured-beo.summary.transportation-notes">Transportation Notes</T>} aria="Transportation Notes" value={content.setupCleanup.transportationNotes} max={5000}
            editable={editable} onChange={(transportationNotes) => setOwn({ transportationNotes })} />
          <EventContacts content={content} />
        </>
      )}
    </>
  );
}

// When the food leaves the kitchen: the event's one time for it, which the
// Kitchen's view of the menu has too. Saved as it is left, by whoever may
// change the event's kitchen times.
function FoodReadyBy({ eventId, time, editable, onSaved, onError }: {
  eventId: string | null;
  time: string | null;
  editable: boolean;
  onSaved?: () => void | Promise<void>;
  onError: (message: string) => void;
}) {
  const { actor } = usePermissions();
  const [saving, setSaving] = useState(false);
  const save = async (next: string | null) => {
    if (!eventId || next === time) return;
    setSaving(true);
    try {
      await preparationApi.setLeavesKitchen(eventId, next);
      await onSaved?.();
      onError("");
    } catch (cause) {
      onError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="structured-field">
      <dt><T id="structured-beo.summary.food-ready-by">Food Ready By</T></dt>
      <dd>
        <TimeInput aria-label="Food Ready By" value={time} disabled={!editable || saving || !actor || !mayEditKitchenMenu(actor)} onChange={(event) => void save(event.target.value || null)} />
      </dd>
    </div>
  );
}

// The locked header text (edited only in Company settings › Company › Templates): a card with
// the Locked text chip, the hint as its tooltip.
function LockedHeader({ blocks, document, values, pictures, hint }: { blocks: TemplateBlock[]; document: StructuredDocument; values: Partial<Record<string, string>>; pictures: Record<string, string>; hint: string }) {
  const locked = blocks.filter((block) => block.kind === "locked");
  if (!locked.length) return null;
  const title = locked.map((block) => blockTitle(block)).join(" · ");
  return (
    <EditorCard id="beo-locked" kind="locked" label="Locked Text" title={title}
      aside={<Chip kind="locked" icon={<Lock size={11} aria-hidden />} title={hint}><T id="structured-beo.tag.locked">Locked Text</T></Chip>}>
      {locked.map((block) => block.kind === "locked" && (
        <Fragment key={block.id}>
          {!beoSectionPrints({ key: "locked", block }, document, values) && <div><NotPrinting /></div>}
          <RichView doc={block.content} values={values} pictures={pictures} />
        </Fragment>
      ))}
    </EditorCard>
  );
}

// --- From the proposal ----------------------------------------------------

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
        onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }} />
      {!value && recipeNote && (
        <button type="button" className="doc-text-button" onClick={() => { onChange(recipeNote); box.current?.focus(); }}>
          <T id="structured-beo.note.use-recipe">Use Recipe Note</T>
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
        <button type="button" className="doc-text-button structured-beo-add-note" aria-label={`Add Note to ${line.name || "this line"}`} onClick={() => setOpenKey(line.key)}>
          <T id="structured-beo.note.add">Add Note</T>
        </button>
      )
      : null;
    const body = open
      ? <NoteBox line={line} value={note} recipeNote={(line.recipeId && recipeNotes[line.recipeId]) || ""} onChange={(value) => onNote(line.key, value)} onClose={() => setOpenKey(null)} />
      : !note ? null
        : editable
          ? (
            <button type="button" className="structured-beo-note structured-beo-note-text" onClick={() => setOpenKey(line.key)}>
              <span className="sr-only"><T id="structured-beo.note.edit" values={{ name: line.name || "this line" }}>{"Edit Note for {name}: "}</T></span>{note}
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
// An editable (overridden) line is a compact bordered row; a line
// from the proposal is plain text.
function LineRow({ as: Tag = "li", note, children, tools, servings, open = false }: { as?: "li" | "div"; note: LineNoteParts; children: ReactNode; tools?: ReactNode; servings?: ReactNode; open?: boolean }) {
  return (
    <Tag className={`structured-beo-line${open ? " doc-row" : ""}${servings ? " has-servings" : ""}`}>
      <span className="structured-beo-line-main">{children}</span>
      {note.control && <span className="structured-beo-line-note">{note.control}</span>}
      {servings}
      {note.body && <div className="structured-beo-line-body">{note.body}</div>}
      {tools}
    </Tag>
  );
}

// A menu group's kitchen note (the BEO's own), under the group's dishes.
function KitchenNote({ group, label, aria, parts, setParts, editable }: {
  group: string;
  label: ReactNode;
  aria: string;
  parts: BeoParts;
  setParts: (next: Partial<BeoParts>) => void;
  editable: boolean;
}) {
  return (
    <label className="structured-beo-kitchen">
      <span>{label}</span>
      <AutoGrowTextarea aria-label={aria} value={parts.kitchenNotes[group] ?? ""} maxLength={2000} disabled={!editable}
        onChange={(event) => setParts({ kitchenNotes: { ...parts.kitchenNotes, [group]: event.target.value } })} />
    </label>
  );
}

function ProposalPart({ part, props, open, parts, setParts, recipeNotes, servings }: {
  part: BeoProposalPart;
  props: Omit<BlockProps, "block">;
  // Overridden and editable: its lines can be edited.
  open: boolean;
  parts: BeoParts;
  setParts: (next: Partial<BeoParts>) => void;
  recipeNotes: Record<string, string>;
  servings: Servings | null;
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
      <Button variant="ghost" size="icon" aria-label={`Move ${aria} Up`} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={12} aria-hidden /></Button>
      <Button variant="ghost" size="icon" aria-label={`Move ${aria} Down`} disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown size={12} aria-hidden /></Button>
      <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${aria}`} onClick={onRemove}><Trash2 size={14} aria-hidden /></Button>
    </span>
  );

  if (part === "menu") {
    const catering = document.catering;
    const setMenu = (menuItems: StructuredDocument["catering"]["menuItems"]) => onChange({ ...document, catering: { ...catering, menuItems } });
    // A custom item's row has its controls too.
    const setCustom = (customItems: StructuredDocument["catering"]["customItems"]) => onChange({ ...document, catering: { ...catering, customItems } });
    const groups = [...new Set(catering.menuItems.map((item) => item.group))];
    const guests = props.context.values.guestCount;
    // Each group's kitchen note, directly under its dishes (one for the whole
    // menu when no dish has a group).
    const kitchenNote = (group: string, label: ReactNode, aria: string) => (
      <KitchenNote group={group} label={label} aria={aria} parts={parts} setParts={setParts} editable={editable} />
    );
    return (
      <div className="structured-beo-part">
        {guests && <p className="doc-card-hint"><Plural id="structured-beo.menu.for-guests" count={Number(guests)} values={{ guests }} one="For {guests} guest" other="For {guests} guests" /></p>}
        {groups.length === 0 && catering.customItems.length === 0 && <p className="doc-card-hint"><T id="structured-beo.menu.none">No menu items.</T></p>}
        {servings && groups.length > 0 && <ServingsHead />}
        {groups.map((group) => (
          <div key={group || "none"} className="structured-beo-group">
            <h4 className="doc-label">{group || <T id="structured-beo.menu.other">Other</T>}</h4>
            <ol className="structured-beo-lines">
              {catering.menuItems.map((item, index) => item.group !== group ? null : (
                <LineRow key={item.id} open={open} note={noteOf({ key: beoLineKey.menu(item), name: item.name, recipeId: item.recipeId })}
                  servings={servings && <ServingsBox servings={servings} id={dishKey(item)} />}
                  tools={tools(item.name, index, catering.menuItems.length, (by) => setMenu(move(catering.menuItems, index, by)), () => setMenu(catering.menuItems.filter((_, at) => at !== index)))}>
                  {text(`Menu Item ${item.name}`, item.name, (name) => setMenu(catering.menuItems.map((one, at) => (at === index ? { ...one, name } : one))))}
                </LineRow>
              ))}
            </ol>
            {open && (
              <Button variant="ghost" onClick={() => setMenu([...catering.menuItems, { id: newId("menu"), recipeId: null, name: "New item", group }])}>
                <Plus size={14} aria-hidden /><T id="structured-beo.menu.add">Add Menu Item</T>
              </Button>
            )}
            {kitchenNote(group,
              <T id="structured-beo.menu.kitchen-note" values={{ group: group || "Other" }}>{"Kitchen Note for {group}"}</T>,
              `Kitchen Note for ${group || "Other"}`)}
          </div>
        ))}
        {catering.customItems.length > 0 && (
          <ol className="structured-beo-lines">
            {catering.customItems.map((item, index) => (
              <LineRow key={item.id} open={open} note={noteOf({ key: beoLineKey.custom(item), name: item.name })}
                tools={tools(item.name, index, catering.customItems.length, (by) => setCustom(move(catering.customItems, index, by)), () => setCustom(catering.customItems.filter((_, at) => at !== index)))}>
                {text(`Custom Item ${item.name}`, item.name, (name) => setCustom(catering.customItems.map((one, at) => (at === index ? { ...one, name } : one))))}
                {item.details && <small className="muted">{item.details}</small>}
              </LineRow>
            ))}
          </ol>
        )}
        {groups.length === 0 && kitchenNote("", <T id="structured-beo.menu.kitchen-note-menu">Kitchen Note</T>, "Kitchen Note")}
      </div>
    );
  }

  if (part === "drinks") {
    const setDrinks = (drinks: StructuredDocument["drinks"]) => onChange({ ...document, drinks });
    return (
      <div className="structured-beo-part">
        {document.drinks.length === 0 && <p className="doc-card-hint"><T id="structured-beo.drinks.none">No drinks.</T></p>}
        {servings && document.drinks.length > 0 && <ServingsHead />}
        <ol className="drink-cards">
          {document.drinks.map((pack, index) => {
            const keys = drinkLineKeys(pack);
            const servingsKey = packageKey({ id: pack.packageId ?? pack.id });
            return (
              <li key={pack.id} className="drink-card" aria-label={pack.name}>
                <div className={`drink-card-head${servings ? " has-servings" : ""}`}>
                  {text(`Drink Package ${index + 1} Name`, pack.name, (name) => setDrinks(document.drinks.map((one, at) => (at === index ? { ...one, name } : one))))}
                  {servings && <ServingsBox servings={servings} id={servingsKey} />}
                  {tools(pack.name, index, document.drinks.length, (by) => setDrinks(move(document.drinks, index, by)), () => setDrinks(document.drinks.filter((_, at) => at !== index)))}
                </div>
                {servings && <ServingsRate servings={servings} id={servingsKey} />}
                <ul className="structured-beo-lines structured-beo-drink-lines" aria-label={`${pack.name} Drinks`}>
                  {pack.lines.map((line, at) => (
                    <LineRow key={keys[at]} open={open} note={noteOf({ key: keys[at], name: line, recipeId: pack.lineRefs[at]?.startsWith("menu:") ? pack.lineRefs[at].slice("menu:".length) : null })}
                      tools={open && (
                        <span className="priced-row-tools">
                          <Button variant="destructive-ghost" size="icon" aria-label={`Remove ${line} From ${pack.name}`}
                            onClick={() => setDrinks(document.drinks.map((one, i) => (i === index ? { ...one, lines: one.lines.filter((_, j) => j !== at), lineRefs: one.lineRefs.filter((_, j) => j !== at) } : one)))}><Trash2 size={12} aria-hidden /></Button>
                        </span>
                      )}>
                      {text(`${pack.name} Drink ${at + 1}`, line, (value) => setDrinks(document.drinks.map((one, i) => (i === index ? { ...one, lines: one.lines.map((l, j) => (j === at ? value : l)) } : one))))}
                    </LineRow>
                  ))}
                </ul>
                {open && (
                  // A drink added here is told apart by its own ref, so its note stays with it.
                  <Button variant="ghost" onClick={() => setDrinks(document.drinks.map((one, i) => (i === index ? { ...one, lines: [...one.lines, "New drink"], lineRefs: [...pack.lines.map((_, j) => one.lineRefs[j] ?? ""), `beo:${crypto.randomUUID()}`] } : one)))}>
                    <Plus size={14} aria-hidden /><T id="structured-beo.drinks.add-line">Add Drink</T>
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
  // The note control before the row's controls, Setup's columns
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
                  number(`Staff Count for ${line.position}`, line.count, (count) => setStaff(document.staffing.map((one, at) => (at === index ? { ...one, count: Math.round(count) } : one)))),
                  number(`Hours for ${line.position}`, line.hours, (hours) => setStaff(document.staffing.map((one, at) => (at === index ? { ...one, hours } : one)))),
                ], noteOf({ key: beoLineKey.staff(line), name: line.position }),
                tools(line.position, index, document.staffing.length, (by) => setStaff(move(document.staffing, index, by)), () => setStaff(document.staffing.filter((_, at) => at !== index))))}
              </Fragment>
            ))}
          </tbody>
        </table>
        {open && (
          <Button variant="ghost" onClick={() => setStaff([...document.staffing, { id: newId("staff"), position: "Staff", hourlyRateCents: 0, hours: 0, count: 1 }])}>
            <Plus size={14} aria-hidden /><T id="structured-beo.staff.add">Add Staff Line</T>
          </Button>
        )}
      </div>
    );
  }

  const setSetup = (rentals: StructuredDocument["rentals"]) => onChange({ ...document, rentals });
  return (
    <div className="structured-beo-part">
      <table className="doc-table priced-table" aria-label="Setup / Decor">
        <thead><tr><th><T id="structured-beo.setup.item">Item</T></th><th><T id="structured-beo.setup.qty">Qty</T></th><th><T id="structured-beo.setup.details">Details</T></th><th /></tr></thead>
        <tbody>
          {document.rentals.map((line, index) => (
            <Fragment key={line.id}>
              {tableRows([
                text(`Setup Item ${index + 1}`, line.item, (item) => setSetup(document.rentals.map((one, at) => (at === index ? { ...one, item } : one)))),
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
          <Plus size={14} aria-hidden /><T id="structured-beo.setup.add">Add Setup Item</T>
        </Button>
      )}
    </div>
  );
}

// --- On a phone ----------------------------------------------------------------

// A line's sheet on a phone: its note (the BEO's own, written whether or not
// the section is overridden) and, overridden, the line's own fields, Move up,
// Move down and Remove from this BEO.
type SheetLine = {
  key: string;
  name: string;
  // Where the line sits ("Mains", its package), for "<group> · from the proposal".
  group: string;
  // The note box's label; a drink package has no note.
  noteLabel?: ReactNode;
  recipeId?: string | null;
  fields?: ReactNode;
  move?: { index: number; count: number; onMove: (by: number) => void };
  onRemove?: () => void;
};

const kitchenAndBar = <T id="structured-beo.sheet.note-kitchen">Note for the Kitchen and Bar (Optional)</T>;
const nameLabel = <T id="structured-beo.sheet.name">Name</T>;
const swap = <Item,>(list: Item[], a: number, b: number) => {
  const next = [...list];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
};

function LineSheet({ line, note, recipeNote, focus, overridden, editable, onNote, onClose }: {
  line: SheetLine;
  note: string;
  recipeNote: string;
  // Opened from the note or "+ Add note": the box has the focus.
  focus: boolean;
  overridden: boolean;
  editable: boolean;
  onNote: (value: string) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const help = useId();
  const fromRecipe = Boolean(recipeNote.trim() && note.trim() && note.startsWith(recipeNote.trim()));
  return (
    <RowSheet title={line.name || "—"} onClose={onClose}
      description={overridden
        ? <T id="structured-beo.sheet.overridden" values={{ group: line.group }}>{"{group} · overridden"}</T>
        : <T id="structured-beo.sheet.from-proposal" values={{ group: line.group }}>{"{group} · from the proposal"}</T>}
      actions={<SheetActions editable={editable} onDone={onClose} move={line.move} onRemove={line.onRemove}
        removeLabel={<T id="structured-beo.sheet.remove">Remove From This BEO</T>} />}>
      {line.noteLabel && (
        <>
          <SheetField label={line.noteLabel}>
            <AutoGrowTextarea ref={box} autoFocus={focus} aria-describedby={help} value={note} maxLength={BEO_LINE_NOTE_MAX} disabled={!editable}
              onChange={(event) => onNote(event.target.value)} />
          </SheetField>
          <p id={help} className="doc-sheet-note">
            {fromRecipe && <><T id="structured-beo.sheet.from-recipe">Started from the recipe's note.</T>{" "}</>}
            <T id="structured-beo.sheet.prints">Prints under this line on the BEO and the kitchen sheet.</T>
          </p>
          {!note && recipeNote && editable && (
            <p className="doc-sheet-note">
              <Button variant="outline" onClick={() => { onNote(recipeNote); box.current?.focus(); }}><T id="structured-beo.note.use-recipe">Use Recipe Note</T></Button>
            </p>
          )}
        </>
      )}
      {line.fields}
    </RowSheet>
  );
}

// A part from the proposal on a phone: a row per line (its name, its note in
// italics under it or "+ Add note", "⋯" for its sheet), dishes under their
// course and drinks under their package as tinted headings, each course's
// kitchen note after its dishes; overridden, full-width buttons add lines.
function PhoneProposalPart({ part, props, open, parts, setParts, recipeNotes, servings }: {
  part: BeoProposalPart;
  props: Omit<BlockProps, "block">;
  // Overridden and editable: its lines can be edited.
  open: boolean;
  parts: BeoParts;
  setParts: (next: Partial<BeoParts>) => void;
  recipeNotes: Record<string, string>;
  servings: Servings | null;
}) {
  const { document, editable } = props;
  const [sheet, setSheet] = useState<{ key: string; focus: boolean } | null>(null);
  // A removed line takes its note with it.
  const onChange = (next: StructuredDocument) => props.onChange(pruneLineNotes(next));
  const close = () => setSheet(null);
  const notes = parts.lineNotes;
  // The lines on screen, for the open sheet.
  const lines: SheetLine[] = [];
  const field = (label: ReactNode, value: string, set: (value: string) => void, max = 200) => (
    <SheetField label={label}><input value={value} maxLength={max} onChange={(event) => set(event.target.value)} /></SheetField>
  );
  const row = (line: SheetLine, { end, under }: { end?: ReactNode; under?: ReactNode } = {}) => {
    lines.push(line);
    const note = notes[line.key] ?? "";
    const name = line.name || "this line";
    const edit = (focus: boolean) => setSheet({ key: line.key, focus });
    const noteView = !note
      ? editable && (
        <button type="button" className="doc-phone-add-note" aria-label={`Add Note to ${name}`} onClick={() => edit(true)}>
          <Plus size={14} aria-hidden /><T id="structured-beo.note.add">Add Note</T>
        </button>
      )
      : editable
        ? (
          <button type="button" className="doc-phone-note" onClick={() => edit(true)}>
            <span className="sr-only"><T id="structured-beo.note.edit" values={{ name }}>{"Edit Note for {name}: "}</T></span>{note}
          </button>
        )
        : <span className="doc-row-note">{note}</span>;
    return (
      <PhoneRow key={line.key} name={line.name || "—"} label={name} end={end}
        under={<>{under}{line.noteLabel && noteView}</>}
        onOpen={editable ? () => edit(false) : undefined} />
    );
  };
  const moved = <Item,>(list: Item[], index: number, set: (list: Item[]) => void) =>
    ({ index, count: list.length, onMove: (by: number) => set(move(list, index, by)) });

  // A line's servings: at the end of its row, changed in its sheet.
  const servingsField = (id: string) => servings && (
    <div className="structured-beo-servings-field"><SheetField label={<T id="structured-beo.servings.head">Servings</T>}><ServingsBox servings={servings} id={id} /></SheetField></div>
  );
  const servingsEnd = (id: string) => servings && <strong>{servingsNow(servings, id) || "—"}</strong>;

  let body: ReactNode;
  if (part === "menu") {
    const catering = document.catering;
    const setMenu = (menuItems: StructuredDocument["catering"]["menuItems"]) => onChange({ ...document, catering: { ...catering, menuItems } });
    const setCustom = (customItems: StructuredDocument["catering"]["customItems"]) => onChange({ ...document, catering: { ...catering, customItems } });
    const groups = [...new Set(catering.menuItems.map((item) => item.group))];
    const guests = props.context.values.guestCount;
    const customGroup = "Custom Items";
    body = (
      <>
        {guests && <p className="doc-card-hint"><Plural id="structured-beo.menu.for-guests" count={Number(guests)} values={{ guests }} one="For {guests} guest" other="For {guests} guests" /></p>}
        {groups.length === 0 && catering.customItems.length === 0 && <p className="doc-card-hint"><T id="structured-beo.menu.none">No menu items.</T></p>}
        {groups.map((group) => {
          const course = group || "Other";
          // A dish moves among its course's dishes.
          const items = catering.menuItems.flatMap((item, index) => (item.group === group ? [{ item, index }] : []));
          return (
            <div key={group || "none"} className="structured-beo-group">
              <div className="doc-phone-group"><h4>{group || <T id="structured-beo.menu.other">Other</T>}</h4></div>
              <ol className="doc-phone-rows" aria-label={`${course} Dishes`}>
                {items.map(({ item, index }, at) => row({
                  key: beoLineKey.menu(item), name: item.name, group: course, noteLabel: kitchenAndBar, recipeId: item.recipeId,
                  fields: <>{servingsField(dishKey(item))}{open && field(nameLabel, item.name, (name) => setMenu(catering.menuItems.map((one, i) => (i === index ? { ...one, name } : one))))}</>,
                  move: open ? { index: at, count: items.length, onMove: (by) => setMenu(swap(catering.menuItems, index, items[at + by].index)) } : undefined,
                  onRemove: open ? () => { close(); setMenu(catering.menuItems.filter((_, i) => i !== index)); } : undefined,
                }, { end: servingsEnd(dishKey(item)) }))}
              </ol>
              {open && (
                <PhoneAdd onClick={() => {
                  const added = { id: newId("menu"), recipeId: null, name: "New item", group };
                  setMenu([...catering.menuItems, added]);
                  setSheet({ key: beoLineKey.menu(added), focus: false });
                }}>
                  <T id="structured-beo.menu.add">Add Menu Item</T>
                </PhoneAdd>
              )}
              <KitchenNote group={group} parts={parts} setParts={setParts} editable={editable} aria={`Kitchen Note for ${course}`}
                label={<T id="structured-beo.menu.kitchen-note" values={{ group: course }}>{"Kitchen Note for {group}"}</T>} />
            </div>
          );
        })}
        {catering.customItems.length > 0 && (
          <div className="structured-beo-group">
            <div className="doc-phone-group"><h4><T id="structured-beo.phone.custom-items">Custom Items</T></h4></div>
            <ol className="doc-phone-rows" aria-label="Custom Items">
              {catering.customItems.map((item, index) => row({
                key: beoLineKey.custom(item), name: item.name, group: customGroup, noteLabel: kitchenAndBar,
                fields: open && field(nameLabel, item.name, (name) => setCustom(catering.customItems.map((one, i) => (i === index ? { ...one, name } : one)))),
                move: open ? moved(catering.customItems, index, setCustom) : undefined,
                onRemove: open ? () => { close(); setCustom(catering.customItems.filter((_, i) => i !== index)); } : undefined,
              }, { under: item.details && <span className="doc-phone-row-under">{item.details}</span> }))}
            </ol>
          </div>
        )}
        {groups.length === 0 && (
          <KitchenNote group="" parts={parts} setParts={setParts} editable={editable} aria="Kitchen Note"
            label={<T id="structured-beo.menu.kitchen-note-menu">Kitchen Note</T>} />
        )}
      </>
    );
  } else if (part === "drinks") {
    const setDrinks = (drinks: StructuredDocument["drinks"]) => onChange({ ...document, drinks });
    body = (
      <>
        {document.drinks.length === 0 && <p className="doc-card-hint"><T id="structured-beo.drinks.none">No drinks.</T></p>}
        {document.drinks.map((pack, index) => {
          const keys = drinkLineKeys(pack);
          const setPack = (change: Partial<DrinkPackageCopy>) => setDrinks(document.drinks.map((one, i) => (i === index ? { ...one, ...change } : one)));
          // The package itself has a sheet: its servings and, overridden, its name, Move and Remove.
          const packKey = `package:${pack.id}`;
          const servingsKey = packageKey({ id: pack.packageId ?? pack.id });
          const hasSheet = editable && (open || servings);
          if (hasSheet) lines.push({
            key: packKey, name: pack.name, group: "Drinks", fields: <>{servingsField(servingsKey)}{open && field(nameLabel, pack.name, (name) => setPack({ name }))}</>,
            ...(open && { move: moved(document.drinks, index, setDrinks), onRemove: () => { close(); setDrinks(document.drinks.filter((_, i) => i !== index)); } }),
          });
          return (
            <div key={pack.id} className="structured-beo-group">
              <div className="doc-phone-group">
                <h4>{pack.name || "—"}</h4>
                {servings && <span className="beo-servings-end">{servingsNow(servings, servingsKey)}</span>}
                {hasSheet && (
                  <button type="button" className="doc-phone-more" aria-label={`More for ${pack.name || `drink package ${index + 1}`}`} onClick={() => setSheet({ key: packKey, focus: false })}>
                    <MoreHorizontal size={18} aria-hidden />
                  </button>
                )}
              </div>
              <ol className="doc-phone-rows" aria-label={`${pack.name} Drinks`}>
                {pack.lines.map((line, at) => row({
                  key: keys[at], name: line, group: pack.name, noteLabel: kitchenAndBar,
                  recipeId: pack.lineRefs[at]?.startsWith("menu:") ? pack.lineRefs[at].slice("menu:".length) : null,
                  fields: open && field(nameLabel, line, (value) => setPack({ lines: pack.lines.map((one, j) => (j === at ? value : one)) })),
                  onRemove: open ? () => { close(); setPack({ lines: pack.lines.filter((_, j) => j !== at), lineRefs: pack.lineRefs.filter((_, j) => j !== at) }); } : undefined,
                }))}
              </ol>
              {open && (
                // A drink added here is told apart by its own ref, so its note stays with it.
                <PhoneAdd onClick={() => {
                  const next = { lines: [...pack.lines, "New drink"], lineRefs: [...pack.lines.map((_, j) => pack.lineRefs[j] ?? ""), `beo:${crypto.randomUUID()}`] };
                  setPack(next);
                  setSheet({ key: drinkLineKeys({ id: pack.id, ...next }).at(-1)!, focus: false });
                }}>
                  <T id="structured-beo.drinks.add-line">Add Drink</T>
                </PhoneAdd>
              )}
            </div>
          );
        })}
      </>
    );
  } else if (part === "staff") {
    const staffing = document.staffing;
    const setStaff = (next: StructuredDocument["staffing"]) => onChange({ ...document, staffing: next });
    body = (
      <>
        {staffing.length > 0 && <PhoneRowsHead start={<T id="structured-beo.staff.position">Position</T>} end={<T id="structured-beo.phone.staff-hours">Staff · Hours</T>} />}
        <ol className="doc-phone-rows" aria-label="Staff">
          {staffing.map((line, index) => {
            const update = (change: Partial<StructuredDocument["staffing"][number]>) => setStaff(staffing.map((one, at) => (at === index ? { ...one, ...change } : one)));
            return row({
              key: beoLineKey.staff(line), name: line.position, group: "Staff",
              noteLabel: <T id="structured-beo.sheet.note-team">Note for the Team (Optional)</T>,
              fields: open && (
                <>
                  {field(<T id="structured-beo.staff.position">Position</T>, line.position, (position) => update({ position }))}
                  <SheetField label={<T id="structured-beo.staff.count"># of staff</T>}>
                    <NumberInput label={`Staff Count for ${line.position}`} value={line.count} disabled={false} onChange={(count) => update({ count: Math.round(count) })} />
                  </SheetField>
                  <SheetField label={<T id="structured-beo.staff.hours">Hours</T>}>
                    <NumberInput label={`Hours for ${line.position}`} value={line.hours} disabled={false} onChange={(hours) => update({ hours })} />
                  </SheetField>
                </>
              ),
              move: open ? moved(staffing, index, setStaff) : undefined,
              onRemove: open ? () => { close(); setStaff(staffing.filter((_, at) => at !== index)); } : undefined,
            }, { end: <T id="structured-beo.phone.staff-end" values={{ count: line.count, hours: line.hours }}>{"{count} · {hours} h"}</T> });
          })}
        </ol>
        {open && (
          <PhoneAdd onClick={() => {
            const added = { id: newId("staff"), position: "Staff", hourlyRateCents: 0, hours: 0, count: 1 };
            setStaff([...staffing, added]);
            setSheet({ key: beoLineKey.staff(added), focus: false });
          }}>
            <T id="structured-beo.staff.add">Add Staff Line</T>
          </PhoneAdd>
        )}
      </>
    );
  } else {
    const rentals = document.rentals;
    const setSetup = (next: StructuredDocument["rentals"]) => onChange({ ...document, rentals: next });
    body = (
      <>
        {rentals.length > 0 && <PhoneRowsHead start={<T id="structured-beo.setup.item">Item</T>} end={<T id="structured-beo.setup.qty">Qty</T>} />}
        <ol className="doc-phone-rows" aria-label="Setup / Decor">
          {rentals.map((line, index) => {
            const update = (change: Partial<StructuredDocument["rentals"][number]>) => setSetup(rentals.map((one, at) => (at === index ? { ...one, ...change } : one)));
            return row({
              key: beoLineKey.setup(line), name: line.item, group: "Setup & Decor",
              noteLabel: <T id="structured-beo.sheet.note">Note (Optional)</T>,
              fields: open && (
                <>
                  {field(<T id="structured-beo.setup.item">Item</T>, line.item, (item) => update({ item }))}
                  <SheetField label={<T id="structured-beo.setup.qty">Qty</T>}>
                    <NumberInput label={`Quantity of ${line.item}`} value={line.quantity} disabled={false} onChange={(quantity) => update({ quantity })} />
                  </SheetField>
                  {field(<T id="structured-beo.setup.details">Details</T>, line.details, (details) => update({ details }), 500)}
                </>
              ),
              move: open ? moved(rentals, index, setSetup) : undefined,
              onRemove: open ? () => { close(); setSetup(rentals.filter((_, at) => at !== index)); } : undefined,
            }, { end: line.quantity, under: line.details && <span className="doc-phone-row-under">{line.details}</span> });
          })}
        </ol>
        {open && (
          <PhoneAdd onClick={() => {
            const added = { id: newId("setup"), itemId: null, item: "New item", details: "", category: "", unitPriceCents: 0, quantity: 1, source: "manual" as const, generatedQuantity: null, associatedFrom: [] };
            setSetup([...rentals, added]);
            setSheet({ key: beoLineKey.setup(added), focus: false });
          }}>
            <T id="structured-beo.setup.add">Add Setup Item</T>
          </PhoneAdd>
        )}
      </>
    );
  }

  const current = sheet ? lines.find((line) => line.key === sheet.key) : undefined;
  return (
    <div className="structured-beo-part">
      {body}
      {current && (
        <LineSheet line={current} note={notes[current.key] ?? ""} recipeNote={(current.recipeId && recipeNotes[current.recipeId]) || ""}
          focus={Boolean(sheet?.focus)} overridden={open} editable={editable} onClose={close}
          onNote={(value) => setParts({ lineNotes: withNote(notes, current.key, value) })} />
      )}
    </div>
  );
}

// --- Timeline -----------------------------------------------------------------

// The event's timeline, edited here and nowhere else: each row saves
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

function TimelineEditor({ eventId, stored, full, editable, onSaved, onError, keyMoments, onKeyMoments }: {
  eventId: string;
  stored: BeoTimelineRow[];
  // The BEO also prints when a row ends and where it is.
  full: boolean;
  editable: boolean;
  onSaved: () => void;
  onError: (message: string) => void;
  // The rows marked as key moments, which the BEO's own Save keeps. Null: its template doesn't show them.
  keyMoments: string[] | null;
  onKeyMoments: (rows: string[]) => void;
}) {
  const [timeline, setTimeline] = useState<EventTimeline | null>(null);
  const [drafts, setDrafts] = useState<RowDraft[]>([]);
  const [busy, setBusy] = useState(false);
  // A time box reports its value as it is left, so a row is saved once that
  // change is in.
  const draftsRef = useRef(drafts);
  const keyMomentHint = useCopy("structured-beo.timeline.key-moment", "A key moment stands out in the BEO's Schedule.");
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
      onSaved();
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
          <Button variant="outline" disabled={disabled} onClick={addBuilt}><T id="structured-beo.timeline.add-built">Add These to the Timeline</T></Button>
        </div>
      )}
      {drafts.length === 0 && fromBuilt.length === 0 && <p className="doc-card-hint"><T id="structured-beo.timeline.none">No timeline rows yet.</T></p>}
      {drafts.length > 0 && (
        <table className={`doc-table structured-beo-timeline-table${keyMoments ? " has-key-moments" : ""}`} aria-label="Timeline">
          <thead>
            <tr>
              <th scope="col"><T id="structured-beo.timeline.time">Time</T></th>
              <th scope="col"><T id="structured-beo.timeline.what">What Happens</T></th>
              <th scope="col"><T id="structured-beo.timeline.who">Who / Notes</T></th>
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
                    <TimeInput aria-label={`Time for Timeline Row ${index + 1}`} value={row.startTime} disabled={disabled}
                      onChange={(event) => update(row.key, { startTime: event.target.value })} />
                    {full && entry && <small className="muted structured-beo-timeline-date"><T id="structured-beo.timeline.until" values={{ time: formatBusinessTime(entry.endTime) }}>{"until {time}"}</T></small>}
                  </td>
                  <td>
                    <input aria-label={`What Happens in Timeline Row ${index + 1}`} value={row.activity} maxLength={500} disabled={disabled} onChange={(event) => update(row.key, { activity: event.target.value })} />
                    {full && entry?.where && <small className="muted structured-beo-timeline-date"><T id="structured-beo.timeline.where" values={{ place: entry.where }}>{"at {place}"}</T></small>}
                  </td>
                  <td>
                    <span className="structured-beo-timeline-who">
                      {who && <small className="structured-beo-who-chip">{who}</small>}
                      <input aria-label={`Who or Notes for Timeline Row ${index + 1}`} value={row.notes} maxLength={300} disabled={disabled} onChange={(event) => update(row.key, { notes: event.target.value })} />
                    </span>
                  </td>
                  <td>
                    {keyMoments && row.entryId && (
                      <Button variant="ghost" size="icon" className="structured-beo-key-moment" aria-pressed={keyMoments.includes(row.entryId)} aria-label={`Key Moment: Timeline Row ${index + 1}`} title={keyMomentHint} disabled={!editable}
                        onClick={() => onKeyMoments(keyMoments.includes(row.entryId!) ? keyMoments.filter((one) => one !== row.entryId) : [...keyMoments, row.entryId!])}>
                        <Star size={14} aria-hidden />
                      </Button>
                    )}
                    <Button variant="destructive-ghost" size="icon" aria-label={`Remove Timeline Row ${index + 1}`} disabled={disabled} onClick={() => remove(row)}><X size={14} aria-hidden /></Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <Button variant="ghost" disabled={disabled || drafts.length >= 100}
        onClick={() => setDrafts((current) => [...current, { key: newId("timeline"), entryId: null, date: eventDay, startTime: "", activity: "", notes: "" }])}>
        <Plus size={14} aria-hidden /><T id="structured-beo.timeline.add">Add Timeline Row</T>
      </Button>
    </div>
  );
}
