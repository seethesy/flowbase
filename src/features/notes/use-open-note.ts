import { useCallback, useEffect, useRef, useState } from "react";
import type { NoteDoc } from "../../../shared/notes";
import { sameRichText } from "../../../shared/rich-text-plain";
import type { RichTextDoc } from "../../components/rich-text/extensions";
import { ApiRequestError } from "../../services/core";
import { notesApi } from "../../services/notes";

// An open note's saving, the same wherever it is edited: the Notes card, its own
// page, the pinned card and a Note on a page. The text saves by itself a moment
// after typing stops, and at once when the editor loses focus, on Ctrl+S or
// before the person moves on. Saves and renames go out one at a time, each from
// the version the last one left, so a person is never refused by their own
// change. A save from an older version than the stored one is refused, and
// nothing is overwritten until the person chooses.

export const AUTOSAVE_MS = 1_200;

// "saving" covers the moment between typing and the save, too.
export type NoteSaveState = "saved" | "saving" | "failed" | "stale";

export type OpenNote = {
  doc: NoteDoc;
  state: NoteSaveState;
  // Whether the person has changed the text since it was opened.
  typed: boolean;
  // The text the editor starts from, and a key that changes when it must start
  // again (someone else's save, a restore, a reload).
  text: () => RichTextDoc;
  textKey: number;
  type: (text: RichTextDoc) => void;
  onFocus: (inside: boolean) => void;
  // Saves what is typed and answers whether nothing is left unsaved.
  flush: () => Promise<boolean>;
  overwrite: () => Promise<boolean>;
  // Shows the stored note again, dropping what is typed here.
  reload: () => Promise<void>;
  rename: (title: string) => Promise<void>;
  // The version the next save is made from, for a restore, and the note it left.
  version: () => string;
  show: (doc: NoteDoc) => void;
};

const newer = (a: NoteDoc, b: NoteDoc) => Date.parse(a.updatedAt) > Date.parse(b.updatedAt);

export function useOpenNote(doc: NoteDoc, onSaved: (doc: NoteDoc) => void): OpenNote {
  const [state, setState] = useState<NoteSaveState>("saved");
  const [typed, setTyped] = useState(false);
  const [textKey, setTextKey] = useState(0);
  const [focused, setFocused] = useState(false);
  // What is typed and not saved yet, and the stored note it was typed on.
  const unsaved = useRef<RichTextDoc | null>(null);
  const base = useRef(doc);
  const refused = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const report = useRef(onSaved);
  report.current = onSaved;

  const next = useCallback(<R,>(job: () => Promise<R>): Promise<R> => {
    const result = queue.current.then(job);
    queue.current = result.catch(() => undefined);
    return result;
  }, []);

  // One save of what is typed. True unless it was refused or didn't go through.
  const save = useCallback((force = false) => {
    window.clearTimeout(timer.current);
    return next(async () => {
      const text = unsaved.current;
      if (!text) return true;
      if (refused.current && !force) return false;
      setState("saving");
      try {
        const { id, updatedAt } = base.current;
        const saved = await notesApi.save(id, { content: text, updatedAt, ...(force && { force: true }) });
        base.current = saved;
        refused.current = false;
        // Typing that happened meanwhile has its own save coming.
        if (unsaved.current === text) {
          unsaved.current = null;
          setState("saved");
        }
        report.current(saved);
        return true;
      } catch (cause) {
        refused.current = cause instanceof ApiRequestError && cause.code === "STALE";
        setState(refused.current ? "stale" : "failed");
        return false;
      }
    });
  }, [next]);

  const flush = useCallback(async () => {
    while (unsaved.current) if (!(await save())) return false;
    return true;
  }, [save]);

  const type = useCallback((text: RichTextDoc) => {
    unsaved.current = text;
    setTyped(true);
    if (refused.current) return;
    setState("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), AUTOSAVE_MS);
  }, [save]);

  const show = useCallback((stored: NoteDoc) => {
    window.clearTimeout(timer.current);
    unsaved.current = null;
    refused.current = false;
    base.current = stored;
    setState("saved");
    setTextKey((key) => key + 1);
    report.current(stored);
  }, []);
  const reload = useCallback(async () => show(await notesApi.get(base.current.id)), [show]);

  // A newer copy of the note, from a rename or from someone else. With the same
  // text (a rename, a pin) the next save simply starts from it. New text shows
  // unless the person is in the middle of their own, whose save is then refused.
  const take = useCallback((stored: NoteDoc, busy: boolean) => {
    if (!newer(stored, base.current)) return;
    const same = sameRichText(stored.content, base.current.content);
    if (!same && (busy || unsaved.current)) return;
    base.current = stored;
    if (!same) setTextKey((key) => key + 1);
  }, []);
  useEffect(() => take(doc, focused), [doc, focused, state, take]);

  const rename = useCallback((title: string) => next(async () => {
    const renamed = await notesApi.rename(base.current.id, title);
    take(renamed, true);
    report.current(renamed);
  }), [next, take]);

  // What is still typed when the note goes off the screen is saved as it goes.
  useEffect(() => () => void flush(), [flush]);

  return {
    doc, state, typed, textKey, type, flush, reload, rename, show,
    text: useCallback(() => unsaved.current ?? base.current.content, []),
    onFocus: setFocused,
    overwrite: useCallback(() => save(true), [save]),
    version: useCallback(() => base.current.updatedAt, []),
  };
}
