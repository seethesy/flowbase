import { useSyncExternalStore, type ReactNode } from "react";
import { showToast } from "./toast";
import { playSound } from "../../app/sounds";
import "./created.css";

// What an add form's Create hands back once the record exists, so every add
// form plays the same sequence (FormDrawer): its main button turns into a
// check with "Added", the form closes, the new row drops into its list and
// glows pale green, and a toast names the record with Open.

// How long the button's check holds before the form closes.
export const ADDED_CHECK_MS = 480;
// How long a new row counts as just created: its drop-in and glow play
// when it is on screen in that time.
export const CREATED_GLOW_MS = 2500;

export type Created = {
  // The toast's bold first words: "Task added", "BEO created", "Payment recorded".
  lead: ReactNode;
  // The record's name (or the amount, or the email) after them.
  name?: ReactNode;
  // The record's page: the toast's Open. Left out when Create opens the page
  // itself, or the record has no page.
  href?: string;
  // The new record's id: its row glows wherever a list shows it.
  id?: string;
  // No toast: the person is still in another form (a client made inside New event).
  quiet?: boolean;
  // Closes the form, reloads its list, or opens the new record's page.
  done: () => void;
};

const marker = Symbol("created");
type Marked = Created & { [marker]: true };
// An add form's onSubmit returns created({...}) after a successful Create.
export const created = (value: Created): Marked => ({ ...value, [marker]: true });
export const isCreated = (value: unknown): value is Created =>
  typeof value === "object" && value !== null && marker in value;

let fresh: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const snapshot = () => fresh;

// Marks a record as just created by this person, for CREATED_GLOW_MS.
// Rows that arrive through other people's changes are never marked.
export function markCreated(id: string) {
  fresh = new Set(fresh).add(id);
  emit();
  window.setTimeout(() => {
    const left = new Set(fresh);
    left.delete(id);
    fresh = left;
    emit();
  }, CREATED_GLOW_MS);
}
// The ids created in the last CREATED_GLOW_MS.
export const useJustCreated = () => useSyncExternalStore(subscribe, snapshot, snapshot);

// After the form closed: the row's glow, then the toast with the save sound
// (the sound alone when there is no toast).
export function announceCreated(record: Created) {
  if (record.id) markCreated(record.id);
  if (!record.quiet) showToast({ lead: record.lead, text: record.name, href: record.href, check: true });
  else playSound("save");
}

// Plays the sequence for a Create that isn't a FormDrawer's (the client made
// inside New event): `check` shows the button's check, then after the hold
// the record is announced and `done` runs.
export function finishCreate(record: Created, check: (on: boolean) => void) {
  check(true);
  window.setTimeout(() => {
    record.done();
    announceCreated(record);
  }, ADDED_CHECK_MS);
}
