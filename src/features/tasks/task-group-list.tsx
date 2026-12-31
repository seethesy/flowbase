import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TaskSummary } from "../../../shared/tasks";
import { T } from "../../app/copy";
import { hasLanded, openCardOf, setLanded } from "../../app/open-card";
import { usePermissions } from "../../app/permissions";
import { Button, useJustCreated } from "../../components/shared";
import { FoldGroup } from "../../components/shared/fold-group";
import { unfoldAround } from "../../components/shared/unfold-around";
import { GROUP_SHOWS, groupTasks, type TaskGroup } from "./task-groups";

// A Tasks card's tasks on a phone: folded by when they are due, each group with
// its number. Overdue and Today start open; what the person opens or folds is
// kept for them on this device. A search opens the groups with a match, and a
// link to a task (`target`) or a task just made opens its group.

const titles: Record<TaskGroup, ReactNode> = {
  overdue: <T id="task-groups.overdue">Overdue</T>,
  today: <T id="task-groups.today">Today</T>,
  upcoming: <T id="task-groups.upcoming">Upcoming</T>,
  done: <T id="task-groups.done">Done</T>,
};

type Row = { row: TaskSummary; card: ReactNode };

function GroupRows({ rows, target, all }: { rows: Row[]; target: string | null; all: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  const at = target ? rows.findIndex((each) => each.row.id === target) : -1;
  const shown = more || all || at >= GROUP_SHOWS ? rows : rows.slice(0, GROUP_SHOWS);
  // The task a link points to: its card open, in the middle of the screen, with
  // the focus. Back finds the page as it was left.
  useEffect(() => {
    const card = at < 0 ? undefined : list.current?.children[at] as HTMLElement | undefined;
    if (!card || !target || hasLanded(target)) return;
    const show = () => {
      setLanded(target);
      openCardOf(card);
      card.scrollIntoView({ block: "center" });
      card.focus({ preventScroll: true });
    };
    if (!unfoldAround(card)) return show();
    const frame = requestAnimationFrame(show);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for the link, not again when the list changes
  }, [target]);
  return <>
    <ul className="table-phone-cards" ref={list}>{shown.map((each) => each.card)}</ul>
    {shown.length < rows.length && <Button variant="outline" className="task-group-more" onClick={() => setMore(true)}>
      <T id="task-groups.show-all" values={{ count: rows.length }}>{"Show All {count}"}</T>
    </Button>}
  </>;
}

export function TaskGroupList({ rows, card, searching, target, now }: { rows: Row[]; card: string; searching: boolean; target: string | null; now: Date }) {
  const { actor } = usePermissions();
  const fresh = useJustCreated();
  return <div className="task-groups">
    {groupTasks(rows, now).map(({ group, rows: tasks }) => {
      const asked = tasks.find((each) => each.row.id === target || fresh.has(each.row.id))?.row.id;
      return <FoldGroup key={group} title={titles[group]} count={tasks.length} defaultOpen={group === "overdue" || group === "today"}
        remember={{ userId: actor?.userId ?? null, pageKey: "tasks.dashboard", cardKey: `${card}.${group}` }}
        openFor={asked ?? (searching ? "search" : null)}>
        <GroupRows rows={tasks} target={target} all={searching || Boolean(asked)} />
      </FoldGroup>;
    })}
  </div>;
}
