import { useState, type ReactNode } from "react";
import { Pencil, Plus } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import {
  confirmedText,
  noGuestRestrictions,
  restrictionState,
  RESTRICTIONS_DETAIL_MAX,
  type GuestRestrictions,
} from "../../../shared/guest-restrictions";
import type { TagTone } from "../../../shared/restriction-icons";
import { listOptions } from "../../../shared/settings";
import { T } from "../../app/copy";
import { isStale } from "../../components/stale-reload";
import { Button, DetailDrawer, ErrorText, FormField, Section, usePhone } from "../../components/shared";
import { UnsavedLeaveGuard } from "../../components/shared/record-edit";
import { showToast } from "../../components/shared/toast";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { eventsApi } from "../../services/core";
import { useBusinessSettings } from "../../services/settings";
import { GuestTag, GuestTags } from "../common/guest-restrictions";
import "./guest-restrictions-card.css";

// The Guest restrictions card on an event page: its guests' allergies and
// dietary needs, picked from the Settings lists, with one optional line for the
// kitchen, or a tick that the client reported none. It saves by itself, apart
// from the page's Edit.

// The edit in progress. The event page keeps it, so it outlives the card being
// drawn again (the live editor opening).
export type RestrictionsDraft = {
  eventId: string;
  allergies: string[];
  dietary: string[];
  detail: string;
  noneReported: boolean;
  loadedAt: string | null;
};
const draftOf = (eventId: string, value: GuestRestrictions): RestrictionsDraft => ({
  eventId,
  allergies: value.allergies,
  dietary: value.dietary,
  detail: value.detail,
  noneReported: Boolean(value.noneReported),
  loadedAt: value.updatedAt,
});
const contentOf = ({ allergies, dietary, detail, noneReported }: RestrictionsDraft) =>
  JSON.stringify([allergies, dietary, detail.trim(), noneReported]);

export function GuestRestrictionsCard({ event, canEdit, draft: held, onDraft, onSaved, onStale }: {
  event: FlowEvent;
  canEdit: boolean;
  draft: RestrictionsDraft | null;
  onDraft: (draft: RestrictionsDraft | null) => void;
  onSaved: (event: FlowEvent) => void;
  // Someone else saved these first: load the event as it is now.
  onStale: () => void;
}) {
  const value = event.guestRestrictions ?? noGuestRestrictions;
  const draft = canEdit && held?.eventId === event.id ? held : null;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // What the draft started from, so typing back to it asks nothing.
  const dirty = Boolean(draft && contentOf(draft) !== contentOf(draftOf(event.id, value)));

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError("");
    try {
      const { eventId, ...input } = draft;
      const saved = await eventsApi.setGuestRestrictions(eventId, input);
      onDraft(null);
      onSaved(saved);
      showToast({ lead: <T id="events.guest-restrictions.saved">Guest restrictions saved</T>, check: true });
    } catch (cause) {
      if (isStale(cause)) {
        onDraft(null);
        onStale();
        setError("These guest restrictions changed since you opened them, so your changes weren't saved. The card now shows the current ones: make your changes again and save.");
      } else setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section title={<T id="events.guest-restrictions.title">Guest Restrictions</T>}
      action={canEdit && !draft && (
        <Button variant="outline" aria-label="Edit Guest Restrictions" onClick={() => { setError(""); onDraft(draftOf(event.id, value)); }}>
          <Pencil size={14} aria-hidden /> <T id="events.guest-restrictions.edit">Edit</T>
        </Button>
      )}>
      {draft
        ? <Editor draft={draft} saving={saving} dirty={dirty} onChange={onDraft} onSave={() => void save()}
            onCancel={() => { setError(""); onDraft(null); }} />
        : <Reading value={value} />}
      {draft && <UnsavedLeaveGuard dirty={dirty} />}
      <ErrorText message={error} />
    </Section>
  );
}

function Reading({ value }: { value: GuestRestrictions }) {
  const state = restrictionState(value);
  return (
    <div className="guest-restrictions" data-restrictions={state}>
      {state === "not_reviewed" && <p className="muted"><T id="events.guest-restrictions.not-reviewed">Not reviewed yet</T></p>}
      {state === "none_reported" && (
        <p>
          <strong><T id="events.guest-restrictions.none-reported">No guest restrictions reported</T></strong>
          {value.noneReported && <small className="guest-restrictions__confirmed">{confirmedText(value.noneReported)}</small>}
        </p>
      )}
      {value.allergies.length > 0 && (
        <div className="guest-restrictions__row">
          <small className="field-label"><T id="events.guest-restrictions.allergies">Allergies</T></small>
          <GuestTags tone="allergy" labels={value.allergies} />
        </div>
      )}
      {value.dietary.length > 0 && (
        <div className="guest-restrictions__row">
          <small className="field-label"><T id="events.guest-restrictions.dietary">Dietary</T></small>
          <GuestTags tone="dietary" labels={value.dietary} />
        </div>
      )}
      {value.detail && <p className="guest-restrictions__detail">{value.detail}</p>}
    </div>
  );
}

function Editor({ draft, saving, dirty, onChange, onSave, onCancel }: {
  draft: RestrictionsDraft;
  saving: boolean;
  dirty: boolean;
  onChange: (draft: RestrictionsDraft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const settings = useBusinessSettings();
  const tagged = draft.allergies.length + draft.dietary.length > 0;
  // A tag and "none reported" never stand together.
  const setTags = (change: Partial<Pick<RestrictionsDraft, "allergies" | "dietary">>) => {
    const next = { ...draft, ...change };
    onChange({ ...next, noneReported: next.noneReported && !(next.allergies.length + next.dietary.length) });
  };
  const remaining = (list: "allergen" | "dietary_tag", chosen: string[]) =>
    listOptions(settings.lists[list]).map((option) => option.label).filter((label) => !chosen.includes(label));
  return (
    <div className="guest-restrictions guest-restrictions--editing">
      <TagRow tone="allergy" title={<T id="events.guest-restrictions.allergies">Allergies</T>} addLabel="Add an Allergy"
        sheetTitle={<T id="events.guest-restrictions.add-allergy">Add an Allergy</T>}
        labels={draft.allergies} remaining={remaining("allergen", draft.allergies)} onChange={(allergies) => setTags({ allergies })} />
      <TagRow tone="dietary" title={<T id="events.guest-restrictions.dietary">Dietary</T>} addLabel="Add a Dietary Need"
        sheetTitle={<T id="events.guest-restrictions.add-dietary">Add a Dietary Need</T>}
        labels={draft.dietary} remaining={remaining("dietary_tag", draft.dietary)} onChange={(dietary) => setTags({ dietary })} />
      <FormField label={<T id="events.guest-restrictions.detail">Detail for the Kitchen (Optional)</T>}>
        <input value={draft.detail} maxLength={RESTRICTIONS_DETAIL_MAX} onChange={(change) => onChange({ ...draft, detail: change.target.value })} />
      </FormField>
      <label className="guest-restrictions__none">
        <RoundCheck checked={draft.noneReported} disabled={tagged}
          onChange={(change) => onChange({ ...draft, noneReported: change.target.checked })} />
        <T id="events.guest-restrictions.none">No Restrictions Reported By the Client</T>
      </label>
      <div className="guest-restrictions__actions">
        <Button variant="outline" shortcut="cancel-editing" data-drops="" aria-label="Cancel Guest Restrictions" disabled={saving} onClick={onCancel}>
          <T id="events.guest-restrictions.cancel">Cancel</T>
        </Button>
        <Button ownSound shortcut="save" aria-label="Save Guest Restrictions" disabled={saving || !dirty} onClick={onSave}>
          <T id="events.guest-restrictions.save">Save</T>
        </Button>
      </div>
    </div>
  );
}

// One row of tags, each with ×, and Add: a list of the ones left, or on a phone
// a sheet of them.
function TagRow({ tone, title, addLabel, sheetTitle, labels, remaining, onChange }: {
  tone: TagTone;
  title: ReactNode;
  addLabel: string;
  sheetTitle: ReactNode;
  labels: string[];
  remaining: string[];
  onChange: (labels: string[]) => void;
}) {
  const phone = usePhone();
  const [sheet, setSheet] = useState(false);
  const add = <><Plus size={14} aria-hidden /> <T id="events.guest-restrictions.add">Add</T></>;
  return (
    <div className="guest-restrictions__row" role="group" aria-label={tone === "allergy" ? "Allergies" : "Dietary"}>
      <small className="field-label">{title}</small>
      <div className="guest-restrictions__tags">
        {labels.map((label) => (
          <GuestTag key={label} tone={tone} label={label} onRemove={() => onChange(labels.filter((each) => each !== label))} />
        ))}
        {remaining.length > 0 && (phone
          ? <Button variant="outline" aria-label={addLabel} onClick={() => setSheet(true)}>{add}</Button>
          : <Dropdown variant="button" aria-label={addLabel} value="" summary={add}
              options={remaining.map((label) => ({ value: label, label, text: label }))}
              onValueChange={(label) => { if (label) onChange([...labels, label]); }} />)}
      </div>
      {sheet && (
        <DetailDrawer open sheet="bottom" onClose={() => setSheet(false)} title={sheetTitle}
          footer={<Button onClick={() => setSheet(false)}><T id="events.guest-restrictions.add-done">Done</T></Button>}>
          <div className="guest-restrictions__sheet">
            {remaining.map((label) => (
              <Button key={label} variant="outline" onClick={() => onChange([...labels, label])}>
                <Plus size={16} aria-hidden /> {label}
              </Button>
            ))}
          </div>
        </DetailDrawer>
      )}
    </div>
  );
}
