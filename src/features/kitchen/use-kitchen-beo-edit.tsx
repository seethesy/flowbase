import { useMemo, useState } from "react";
import { kitchenBeo } from "../../../shared/kitchen-beo";
import { noKitchenChanges, type KitchenBeoChanges } from "../../../shared/kitchen-beo-changes";
import { cleanChanges } from "../../../shared/kitchen-beo-edits";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import { mayEditKitchenMenu } from "../../../shared/policy";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { confirmDialog, discardChanges } from "../../components/shared";
import { focusInvalidTime } from "../../components/shared/time-input";
import { showToast } from "../../components/shared/toast";
import { isStale } from "../../components/stale-reload";
import { kitchenApi } from "../../services/kitchen";

// Changing an event's Kitchen BEO by hand. The draft holds the kitchen's changes, not
// a copy of the page, so what the event changes meanwhile still shows in it.

type Draft = {
  changes: KitchenBeoChanges;
  // Food Ready By, and what it was when the edit began.
  foodReady: { value: string | null; event: string | null };
  // The version the edit began from. A save over a newer one is refused.
  loadedAt: string | null;
};
export type KitchenBeoEdit = {
  // The person may change the event's kitchen menu.
  canEdit: boolean;
  draft: Draft | null;
  dirty: boolean;
  // Something of the Kitchen BEO is the kitchen's.
  changed: boolean;
  saving: boolean;
  error: string;
  start: () => void;
  cancel: () => Promise<void>;
  save: () => Promise<void>;
  resetAll: () => Promise<void>;
  setFoodReady: (value: string | null) => void;
  change: (next: (changes: KitchenBeoChanges) => KitchenBeoChanges) => void;
};

// The same changes, whatever order they were made in.
function inOneOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inOneOrder);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, each]) => each !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, each]) => [key, inOneOrder(each)]));
}
const textOf = (data: KitchenEventMenu, changes: KitchenBeoChanges) => JSON.stringify(inOneOrder(cleanChanges(data, changes)));

const STALE = "Someone else saved this Kitchen BEO or its Food Ready By since you opened it, so your changes weren't saved. They are still here: note what you need, then choose Cancel to see the current version.";

// `reload` loads the version a save was refused for, once the person lets go of
// what they typed.
export function useKitchenBeoEdit(data: KitchenEventMenu | undefined, onSaved: (menu: KitchenEventMenu) => void, reload: () => void): KitchenBeoEdit {
  const { actor } = usePermissions();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState(false);
  const dirty = useMemo(() => Boolean(data && draft
    && (draft.foodReady.value !== draft.foodReady.event || textOf(data, draft.changes) !== textOf(data, data.edits.changes))), [data, draft]);
  const changed = useMemo(() => Boolean(data && draft && textOf(data, draft.changes) !== textOf(data, noKitchenChanges)), [data, draft]);

  const save = async () => {
    if (!data || !draft || focusInvalidTime()) return;
    const beo = kitchenBeo(data, { changes: draft.changes, editing: true });
    const unnamed = beo.courses.some((course) => course.lines.some((line) => !line.name.trim())) ? "Enter a name for every dish."
      : beo.drinks.some((drink) => !drink.name.trim()) ? "Enter a name for every drink."
      : beo.courses.some((course) => course.key && !course.name.trim()) ? "Enter a name for every course." : "";
    if (unnamed) {
      setError(unnamed);
      return;
    }
    setSaving(true);
    setError("");
    try {
      onSaved(await kitchenApi.saveEventMenu(data.eventId, {
        changes: cleanChanges(data, draft.changes),
        ...(draft.foodReady.value !== draft.foodReady.event && { foodReady: draft.foodReady }),
        loadedAt: draft.loadedAt,
      }));
      setDraft(null);
      showToast({ lead: <T id="kitchen-event-menu.saved">Kitchen BEO saved</T>, check: true });
    } catch (cause) {
      setRefused(isStale(cause));
      setError(isStale(cause) ? STALE : cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return {
    canEdit: Boolean(actor && mayEditKitchenMenu(actor)),
    draft, dirty, changed, saving, error, save,
    start: () => {
      if (!data) return;
      setError("");
      setRefused(false);
      setDraft({ changes: data.edits.changes, foodReady: { value: data.foodReadyTime, event: data.foodReadyTime }, loadedAt: data.edits.updatedAt });
    },
    cancel: async () => {
      if (dirty && !(await discardChanges())) return;
      setError("");
      setDraft(null);
      if (refused) reload();
    },
    resetAll: async () => {
      if (await confirmDialog({
        title: <T id="kitchen-event-menu.reset-all.title">Put everything back to what the event says?</T>,
        body: <T id="kitchen-event-menu.reset-all.body">When you save, every change the kitchen made to the dishes, courses, drinks and notes is gone, and the dishes and drinks added here with them. Food Ready By stays: it is the event's own time.</T>,
        confirmLabel: <T id="kitchen-event-menu.reset-all.confirm">Reset All</T>,
        tone: "danger",
      })) setDraft((now) => now && { ...now, changes: noKitchenChanges });
    },
    setFoodReady: (value) => setDraft((now) => now && { ...now, foodReady: { ...now.foodReady, value } }),
    change: (next) => setDraft((now) => now && { ...now, changes: next(now.changes) }),
  };
}
