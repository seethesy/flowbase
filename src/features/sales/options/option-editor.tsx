import { useEffect, useState, type ReactNode } from "react";
import { useBlocker, useParams } from "react-router-dom";
import { blockTitle } from "../../../../shared/document-template";
import { documentForGuests, optionLinesOf, optionTotals, proposalOptionsPath } from "../../../../shared/proposal-options";
import { documentGuests, withoutBlankCustomLines, type StructuredDocument } from "../../../../shared/structured-document";
import { useCancelEditing } from "../../../app/cancel-editing";
import { T } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { usePermissions } from "../../../app/permissions";
import { useNavigate } from "../../../app/use-navigate";
import { useResource } from "../../../app/useResource";
import { Button, ConfirmationDialog, ErrorText, LoadingSkeleton, PageHeader, showToast } from "../../../components/shared";
import { usePhone } from "../../../components/shared/use-phone";
import { isStale } from "../../../components/stale-reload";
import { proposalsApi } from "../../../services/proposals";
import { Chip, EditorCard, EditorToolbar, PhoneBar, PhoneChips, PhoneHeader, SectionsRail } from "../structured-editor/editor-chrome";
import { withCustomSlot } from "../structured-editor/proposal-from-pdf";
import { SectionFolds } from "../structured-editor/section-folds";
import { BlockEditor, proposalChips } from "../structured-editor/structured-editor";
import { PriceChange } from "./comparison-table";
import { amountText, optionsKey, showOptions } from "./options-view";
import "./options.css";

// Edit Option (/proposals/:id/options/:optionId/edit): the sections of the
// structured editor that have a price, for one option, with its own guest count.
// A save changes the option and nothing else, and refuses to go over someone else's.

const GUESTS = "option-guests";
const nothing = () => undefined;
const nothingSaved = () => Promise.resolve();

export function OptionEditorPage() {
  const { id = "", optionId = "" } = useParams();
  return <OptionEditor key={optionId} proposalId={id} optionId={optionId} />;
}

function OptionEditor({ proposalId, optionId }: { proposalId: string; optionId: string }) {
  const navigate = useNavigate();
  const phone = usePhone();
  const allowed = usePermissions().can("proposals.write");
  const page = useResource(["proposal-option", proposalId, optionId], () => proposalsApi.option(proposalId, optionId), { enabled: allowed });
  // What the option is compared with, for the change beside its total.
  const beside = useResource(optionsKey(proposalId, optionId), () => proposalsApi.options(proposalId, optionId), { enabled: allowed });
  // What was changed since the last save, and the save it was changed from.
  const [draft, setDraft] = useState<{ document: StructuredDocument; revision: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // The save was refused because someone else's went first.
  const [outdated, setOutdated] = useState(false);
  const say = (message: string, stale = false) => {
    setError(message);
    setOutdated(stale);
  };
  const dirty = draft !== null;

  const opened = page.data;
  const editable = Boolean(opened) && !opened?.closed && !saving;
  const done = () => navigate(proposalOptionsPath(proposalId, optionId));
  useCancelEditing(editable ? done : null);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);

  const heading = !phone && (
    <PageHeader pageKey="proposals.option-editor" title={opened
      ? <T id="proposal-options.edit.title" values={{ name: opened.name }}>{"Edit {name}"}</T>
      : <T id="proposal-options.edit-option">Edit Option</T>} />
  );
  const inPage = (content: ReactNode) => (
    <>
      {heading}
      <PageGrid pageKey="proposals.option-editor">
        <Block id="document" name="Document" h={30}>{content}</Block>
      </PageGrid>
    </>
  );
  if (!allowed) return inPage(<p role="alert"><T id="proposal-editor.page.no-access">You can't edit proposals.</T></p>);
  if (page.error) return inPage(<ErrorText message={page.error} />);
  if (!opened) return inPage(<LoadingSkeleton />);

  const document = draft?.document ?? { ...opened.document, values: opened.values };
  const guestCount = documentGuests(document, null);
  const context = { ...opened, values: document.values, guestCount };
  const change = (next: StructuredDocument) => setDraft((now) => ({ document: next, revision: now?.revision ?? opened.revision }));
  const { totalCents } = optionTotals(optionLinesOf(document, []), guestCount);
  const current = beside.data?.current;

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    say("");
    try {
      const saved = withoutBlankCustomLines(draft.document);
      const view = await proposalsApi.saveOption(proposalId, optionId, { lines: optionLinesOf(saved, []), guestCount, revision: draft.revision });
      const revision = view.options.find((option) => option.id === optionId)?.revision ?? draft.revision;
      page.replace({ ...opened, document: saved, values: saved.values, guestCount, revision });
      // What was still being worked out while it saved stays to be saved.
      setDraft((now) => (now === draft || !now ? null : { ...now, revision }));
      showOptions(view);
      showToast({ check: true, lead: <T id="proposal-options.edit.saved">Option saved</T>, text: opened.name });
    } catch (cause) {
      say((cause as Error).message, isStale(cause));
    } finally {
      setSaving(false);
    }
  };
  const loadCurrent = () => {
    setDraft(null);
    say("");
    page.reload();
  };

  const template = withCustomSlot(opened.template, document);
  const blocks = template.content.blocks.filter((block) => block.kind === "priced" || block.kind === "custom" || block.kind === "breakdown");
  const chips = [{ id: GUESTS, label: <T id="proposal-options.edit.guests">Guests</T> }, ...proposalChips(blocks, document.customSections)];
  const total = (
    <>
      <span className="muted"><T id="proposal-options.edit.total">Option Total</T></span>
      <strong aria-label="Option Total">{amountText(totalCents)}</strong>
      {current && (
        <small aria-label="Change From the Current Version">
          <PriceChange cents={totalCents - current.totalCents} />{" "}
          <span className="muted"><T id="proposal-options.edit.from" values={{ number: current.number }}>{"from v{number}"}</T></span>
        </small>
      )}
    </>
  );
  const actions = (
    <>
      <Button variant="outline" disabled={saving} onClick={done}><T id="proposal-options.edit.done">Done</T></Button>
      <Button shortcut="save" ownSound disabled={!editable || !dirty} onClick={() => void save()}>
        {saving ? <T id="proposal-options.edit.saving">Saving…</T> : <T id="proposal-options.edit.save">Save Option</T>}
      </Button>
    </>
  );
  const notices = (
    <>
      <p role="note" className="option-notice info">
        <T id="proposal-options.edit.banner" values={{ name: opened.name }}>{"Editing option: {name}. The proposal is not changed."}</T>
      </p>
      {opened.closed && <p role="alert" className="option-notice option-closed">{opened.closed}</p>}
      <ErrorText message={error} />
      {outdated && <Button variant="outline" className="option-outdated" onClick={loadCurrent}><T id="proposal-options.edit.load-current">Load the Current Version</T></Button>}
    </>
  );
  const sections = (
    <div className="structured-editor-blocks">
      <EditorCard id={GUESTS} kind="fields" label="Guests" title={<T id="proposal-options.edit.guests">Guests</T>}>
        <dl className="structured-fields">
          <div className="structured-field">
            <dt><T id="structured-editor.fields.guests"># of Guests</T></dt>
            <dd><GuestInput value={guestCount} disabled={!editable} onChange={(count) => change(documentForGuests(document, count))} /></dd>
          </div>
        </dl>
        <p className="doc-card-hint"><T id="proposal-options.edit.guests-hint">For this option only. The lead's guest count changes when the option is applied.</T></p>
      </EditorCard>
      {blocks.map((block) => (
        <BlockEditor key={block.id} block={block} context={context} document={document} editable={editable} option
          onChange={change} onError={say} onEventSaved={nothingSaved} pictureUrls={opened.pictures} onPictures={nothing} customAllowed />
      ))}
    </div>
  );
  const leave = (
    <ConfirmationDialog open={blocker.state === "blocked"} onClose={() => blocker.reset?.()}
      title={<T id="proposal-editor.leave.title">Leave without saving?</T>}
      confirmLabel={<T id="proposal-editor.leave.confirm">Leave</T>}
      onConfirm={() => blocker.proceed?.()}>
      <T id="proposal-options.edit.leave">What you changed in this option since the last save is lost.</T>
    </ConfirmationDialog>
  );
  if (phone)
    return inPage(
      <div className="structured-editor structured-editor--phone">
        <PhoneHeader label={<T id="proposal-options.edit.phone-label">Option · Editing</T>} title={opened.name}>
          {dirty && <Chip tone="warning"><T id="structured-editor.phone.unsaved">Unsaved Changes</T></Chip>}
        </PhoneHeader>
        {notices}
        <SectionFolds page="proposals.option-editor" sections={[GUESTS, ...blocks.map((block) => `block-${block.id}`)]} chips={chips}>
          <PhoneChips chips={chips} />
          {sections}
        </SectionFolds>
        <PhoneBar start={total}>{actions}</PhoneBar>
        {leave}
      </div>,
    );
  return inPage(
    <div className="structured-editor">
      <EditorToolbar crumbs={<div className="option-total">{total}</div>} actions={actions}
        state={dirty ? <T id="proposal-options.edit.unsaved">Unsaved changes</T> : <T id="structured-editor.head.saved">No unsaved changes</T>} />
      {notices}
      <div className="structured-editor-body">
        <SectionsRail editable={false} sections={[]} onSections={nothing} items={[
          { id: GUESTS, href: `#${GUESTS}`, label: <T id="proposal-options.edit.guests">Guests</T>, kind: "fields" },
          ...blocks.flatMap((block) => [
            { id: block.id, href: `#block-${block.id}`, label: blockTitle(block), kind: block.kind },
            ...(block.kind === "custom" ? document.customSections : []).map((section) =>
              ({ id: section.id, href: `#custom-${section.id}`, label: section.title || <T id="structured-editor.rail.untitled">Untitled Section</T>, kind: "custom" })),
          ]),
        ]} />
        {sections}
      </div>
      {leave}
    </div>,
  );
}

// The guests stay as typed until they are a whole number.
function GuestInput({ value, disabled, onChange }: { value: number | null; disabled: boolean; onChange: (count: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input aria-label="# of Guests" type="number" min={0} value={typed ?? value ?? ""} disabled={disabled}
      onChange={(event) => {
        setTyped(event.target.value);
        if (/^\d{1,5}$/.test(event.target.value)) onChange(Number(event.target.value));
      }}
      onBlur={() => setTyped(null)} />
  );
}
