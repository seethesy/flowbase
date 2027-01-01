import { useState } from "react";
import type { DetailPullLine } from "../../../../shared/beo-details";
import { isPullLineChecked, isPullLineLoaded, mapPullLine, toggledPullStatus, withPullLine, type PullList, type PullListKey } from "../../../../shared/pull-list";
import { optimistic } from "../../../app/optimistic";
import { queryClient } from "../../../app/queryClient";
import type { SavedBeo } from "../../../offline/copies";
import { isNetworkError, keepCheck } from "../../../offline/db";
import { preparationApi } from "../../../services/preparation";
import { useEventPullLists } from "../../events/pull-sections";

// Checking pull list lines off in a BEO's Details. The document says what is on the
// lists; the event's own pull lists say who may check a line and how it stands now.
export type LineState = { pulled: boolean; loaded: boolean };
export type PullChecks = {
  stateOf: (line: DetailPullLine) => LineState;
  // Null for a line this person can't check off.
  toggleOf: (list: PullListKey | null, line: DetailPullLine) => (() => void) | null;
  error: string;
};

// On the BEO's page: saved as the event's Pull List card saves it. One made as the
// signal goes is kept with the BEO's copy on this device, where there is one.
export function useEventChecks(eventId: string): PullChecks {
  const lists = useEventPullLists(eventId);
  const [error, setError] = useState("");
  const lines = new Map(lists.data?.can.check ? lists.data.lists.flatMap((each) => each.lines.map((line) => [line.id, line] as const)) : []);
  const toggle = async (id: string) => {
    const status = toggledPullStatus(lines.get(id)!.status);
    const at = new Date().toISOString();
    setError("");
    try {
      await optimistic({
        queries: { queryKey: ["event-pull-list", eventId], exact: true },
        apply: (list) => mapPullLine(list as PullList, id, (line) => ({ ...line, status, statusBy: null, statusAt: at })),
        save: () => preparationApi.setPullStatus(eventId, id, status).catch(async (cause: unknown) => {
          if (isNetworkError(cause) && await keepCheck({ eventId, lineId: id, checked: isPullLineChecked(status), at })) return null;
          throw cause;
        }),
        commit: (list, line) => (line ? withPullLine(list as PullList, line) : list),
        queue: `pull-line:${id}`,
      });
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return {
    error,
    stateOf: (line) => {
      const own = line.id ? lines.get(line.id) : undefined;
      return own ? { pulled: isPullLineChecked(own.status), loaded: isPullLineLoaded(own.status) } : line;
    },
    toggleOf: (_, { id }) => (id && lines.has(id) ? () => void toggle(id) : null),
  };
}

// On the copy kept on this device: it shows on the copy at once, and is sent when
// there is a signal again.
export function useCopyChecks(copy: SavedBeo | undefined): PullChecks {
  const [error, setError] = useState("");
  const toggle = async (id: string, checked: boolean) => {
    setError("");
    if (!await keepCheck({ eventId: copy!.eventId, lineId: id, checked, at: new Date().toISOString() })) setError("This check couldn't be saved on this device. Try again.");
    await queryClient.invalidateQueries({ queryKey: ["offline-beo", copy!.eventId] });
  };
  return {
    error,
    stateOf: (line) => line,
    toggleOf: (list, { id, pulled }) => (id && list && copy?.checks?.includes(list) ? () => void toggle(id, !pulled) : null),
  };
}
