import { isPullLineChecked, type PullLine, type PullList } from "../../shared/pull-list";
import type { SavedBeo } from "./copies";

// A pull list line checked, or unchecked, with no signal, on a BEO kept on this
// device: the copy shows it at once, and it waits here until it can be sent. Where
// it waits (src/offline/db.ts) and where it goes (src/offline/sync.ts) are passed in.

export type PullCheck = { lineId: string; eventId: string; checked: boolean; at: string };
export type CheckStore = {
  waiting(): Promise<PullCheck[]>;
  // Leaves one made again meanwhile.
  drop(check: PullCheck): Promise<void>;
};
export type CheckSource = {
  // The event's pull lists; null when the person may no longer see them.
  lines(eventId: string): Promise<PullList | null>;
  // False when the server refuses it.
  save(check: PullCheck): Promise<boolean>;
};

// Whether a check still has something to say: its line is there, isn't so already
// and wasn't changed by someone else after it.
const stillNews = (check: PullCheck, line: PullLine | undefined) =>
  line !== undefined && isPullLineChecked(line.status) !== check.checked && (line.statusAt ?? "") < check.at;

// Sends the checks that wait, event by event. Whatever stops one from reaching the
// server (no signal, a server error) is thrown, and that check and those after it
// wait on.
export async function sendChecks({ store, source }: { store: CheckStore; source: CheckSource }): Promise<void> {
  const waiting = (await store.waiting()).sort((a, b) => a.at.localeCompare(b.at));
  for (const eventId of new Set(waiting.map((check) => check.eventId))) {
    const lines = (await source.lines(eventId))?.lists.flatMap((list) => list.lines) ?? [];
    for (const check of waiting.filter((one) => one.eventId === eventId)) {
      if (stillNews(check, lines.find((line) => line.id === check.lineId))) await source.save(check);
      await store.drop(check);
    }
  }
}

// The copy with a line checked: on its pages, in its details and in its next PDF.
export function withCheck(copy: SavedBeo, { lineId, checked }: Pick<PullCheck, "lineId" | "checked">): SavedBeo {
  const change = <T extends { pullTables?: SavedBeo["beo"]["content"]["pullTables"] }>(content: T): T => ({
    ...content,
    pullTables: content.pullTables?.map((table) => ({
      ...table, sections: table.sections.map((section) => ({ ...section, lines: section.lines.map((line) => (line.id === lineId ? { ...line, pulled: checked, loaded: checked && line.loaded } : line)) })),
    })),
  });
  const { document } = copy;
  const own = document?.context.document.beo;
  return {
    ...copy, drawing: 0,
    beo: { ...copy.beo, content: change(copy.beo.content) },
    ...(document && own?.content && { document: { ...document, context: { ...document.context, document: { ...document.context.document, beo: { ...own, content: change(own.content) } } } } }),
  };
}
