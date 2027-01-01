import { useEffect, useRef, useState, type FormEvent } from "react";
import { businessDefaultsSchema, type BusinessDefaults } from "../../../shared/settings";
import { settingFieldName } from "../../../shared/recent-changes";
import { settingsApi, useBusinessSettings } from "../../services/settings";
import { cardChanged, cardFields, draftOf, mergeCard, valuesOf, type DefaultsCard, type DefaultsDraft } from "./defaults-draft";
import { useSaveState } from "./tabs/common";

// A problem with a value, named as its field is ("Check Idle Cutoff (Minutes): …").
const messageOf = (issue: { code: string; path: PropertyKey[]; message: string }) => {
  if (!["invalid_type", "too_small", "too_big"].includes(issue.code)) return issue.message;
  const name = settingFieldName(issue.path.join(".")) ?? settingFieldName(String(issue.path[0]));
  return `Check ${name ?? "the values"}: ${issue.message}`;
};

// A card's own values, to compare. A list of choices is the same whatever the
// order they were ticked in.
const own = (card: DefaultsCard, draft: DefaultsDraft) => JSON.stringify(cardFields(card).map((key) => draft[key]),
  (_key, value: unknown) => Array.isArray(value) && value.every((each) => typeof each === "string") ? [...value].sort() : value);

// A card's draft of the defaults (defaults-draft.ts). It follows what is saved
// while the card has no unsaved edits of its own; its edits stay through other
// cards' saves. `dirty`: its own fields differ from what is saved.
export function useDefaultsCard(card: DefaultsCard) {
  const settings = useBusinessSettings();
  const [draft, setDraft] = useState(() => draftOf(settings.defaults));
  const shown = useRef<BusinessDefaults>(settings.defaults);
  useEffect(() => {
    const before = shown.current;
    shown.current = settings.defaults;
    if (!cardChanged(card, before, settings.defaults)) return;
    setDraft((current) => own(card, current) === own(card, draftOf(before)) ? draftOf(settings.defaults) : current);
  }, [card, settings.defaults]);
  const save = useSaveState();
  const set = <K extends keyof DefaultsDraft>(key: K, value: DefaultsDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent, notice: string) => {
    event.preventDefault();
    void save.run(async () => {
      // The latest saved defaults, so a value another card or tab saved stays.
      const latest = (await settingsApi.load()).defaults;
      const parsed = businessDefaultsSchema.safeParse(mergeCard(latest, card, valuesOf(draft)));
      if (!parsed.success) throw new Error(messageOf(parsed.error.issues[0]));
      await settingsApi.saveDefaults(parsed.data);
      // What was typed reads as it was saved ("07" as 7), unless the person typed on.
      setDraft((current) => own(card, current) === own(card, draft) ? draftOf(parsed.data) : current);
    }, notice);
  };
  const dirty = own(card, draft) !== own(card, draftOf(settings.defaults));
  return { settings, draft, set, save, submit, dirty };
}
