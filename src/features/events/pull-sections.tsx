import { useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import {
  placedBefore,
  pullGroupNames,
  PULL_GROUP_NAME_MAX,
  pullGroupTaken,
  pullListLabels,
  samePullGroupName,
  withoutPullGroup,
  withPullGroups,
  withPullLineMoved,
  type PullGroup,
  type PullLineMove,
  type PullList,
  type PullListKey,
  type PullSection,
} from "../../../shared/pull-list";
import { T, useCopy } from "../../app/copy";
import { optimistic } from "../../app/optimistic";
import { useResource } from "../../app/useResource";
import { Button, SaveOnBlur } from "../../components/shared";
import { ReorderList, type ReorderRow } from "../../components/shared/reorder-list";
import { Dropdown } from "../../components/ui/Dropdown";
import { preparationApi } from "../../services/preparation";
import "./event-preparation.css";
import "./pull-sections.css";

// A pull list in its sections, for the Pull List card (and the action bar's popup)
// and for the BEO editor: the lines without a section, then a shaded row for each
// section with its lines under it. Each draws its own lines. The people who add
// and remove lines also drag sections and lines, move them by the arrow keys on
// their handles, name and remove sections, and add one from the menu. Every change
// is saved on the event's one pull list and shows at once.

export const useEventPullLists = (eventId: string) =>
  useResource(["event-pull-list", eventId], () => preparationApi.pullList(eventId));

export type PullSectionChanges = {
  add: (list: PullListKey, name: string) => Promise<boolean>;
  rename: (groupId: string, name: string) => Promise<boolean>;
  remove: (groupId: string) => Promise<boolean>;
  moveSection: (groupId: string, before: string | null) => Promise<boolean>;
  moveLine: (lineId: string, to: PullLineMove) => Promise<boolean>;
};

// Each says whether it was saved; `run` shows why not. They are saved one after
// another, as a move names the row it goes before.
export function pullSectionChanges(eventId: string, run: (action: () => Promise<unknown>) => Promise<void>, onSaved?: () => void): PullSectionChanges {
  const change = async (save: () => Promise<PullList>, shown: (list: PullList) => PullList = (list) => list) => {
    let saved = false;
    await run(async () => {
      await optimistic({
        queries: { queryKey: ["event-pull-list", eventId], exact: true },
        apply: (cached) => shown(cached as PullList),
        save,
        commit: (_cached, answer) => answer,
        queue: `pull-sections:${eventId}`,
      });
      saved = true;
      onSaved?.();
    });
    return saved;
  };
  return {
    add: (list, name) => change(() => preparationApi.addPullGroup(eventId, { list, name })),
    rename: (groupId, name) => change(() => preparationApi.renamePullGroup(eventId, groupId, name),
      (list) => withPullGroups(list, groupId, (groups) => groups.map((group) => (group.id === groupId ? { ...group, name } : group)))),
    remove: (groupId) => change(() => preparationApi.removePullGroup(eventId, groupId), (list) => withoutPullGroup(list, groupId)),
    moveSection: (groupId, before) => change(() => preparationApi.movePullGroup(eventId, groupId, before),
      (list) => withPullGroups(list, groupId, (groups) => placedBefore(groups.filter((group) => group.id !== groupId), groups.find((group) => group.id === groupId)!, before))),
    moveLine: (lineId, to) => change(() => preparationApi.movePullLine(eventId, lineId, to), (list) => withPullLineMoved(list, lineId, to)),
  };
}

type Line = { id: string; name: string };
type Row<L> = ReorderRow & { line?: L };

export function PullSections<L extends Line>({ list, sections, changes, searching = false, lineProps, children }: {
  list: PullListKey;
  sections: readonly PullSection<L>[];
  // Null for someone who only reads the sections.
  changes: PullSectionChanges | null;
  // Only the lines found are given: sections without one are left out, and the
  // order can't be changed.
  searching?: boolean;
  lineProps?: (line: L) => Partial<Record<`data-${string}`, string | boolean>>;
  // A line's own content, after its handle.
  children: (line: L, handle: ReactNode) => ReactNode;
}) {
  const rows = sections.flatMap((section): Row<L>[] => [
    ...(section.id !== null && (section.lines.length > 0 || !searching) ? [{ id: section.id, name: section.name ?? "", heading: true }] : []),
    ...section.lines.map((line) => ({ id: line.id, name: line.name, line })),
  ]);
  if (!rows.length) return null;
  const arranged = isArranged(sections, changes, searching);
  // A section goes before the next section, a line before the line under it in
  // the section it is now in, or last there.
  const reorder = async (ids: string[], id: string) => {
    if (!changes) return false;
    const headings = new Set(rows.flatMap((row) => (row.heading ? [row.id] : [])));
    const at = ids.indexOf(id);
    const after = ids.slice(at + 1);
    if (headings.has(id)) return changes.moveSection(id, after.find((each) => headings.has(each)) ?? null);
    return changes.moveLine(id, {
      groupId: ids.slice(0, at).reverse().find((each) => headings.has(each)) ?? null,
      before: after[0] && !headings.has(after[0]) ? after[0] : null,
    });
  };
  return (
    <ReorderList rows={rows} label={pullListLabels[list]} className="pull-lines" fixed={!arranged} onReorder={reorder}
      rowProps={(row) => (row.line ? lineProps?.(row.line) ?? {} : { className: "pull-band" })}>
      {(row, handle) => (row.line ? children(row.line, handle) : <PullBand group={row} changes={changes} handle={handle} />)}
    </ReorderList>
  );
}

// Whether the rows have handles: a list without sections has none.
export const isArranged = (sections: readonly PullSection<unknown>[], changes: PullSectionChanges | null, searching = false) =>
  changes !== null && !searching && sections.some((section) => section.id !== null);

function PullBand({ group, changes, handle }: { group: PullGroup; changes: PullSectionChanges | null; handle: ReactNode }) {
  const removeTitle = useCopy("pull-sections.remove", "Remove Section");
  // A name that is emptied or refused goes back to the saved one.
  const [resets, setResets] = useState(0);
  const rename = async (name: string) => {
    if (!name || !await changes?.rename(group.id, name)) setResets((count) => count + 1);
  };
  return (
    <>
      {handle}
      <span className="pull-band-body">
        {changes ? (
          <SaveOnBlur
            key={resets}
            className="pull-band-name"
            aria-label={`Name of the ${group.name} Section`}
            maxLength={PULL_GROUP_NAME_MAX}
            value={group.name}
            onSave={(name) => void rename(name)}
          />
        ) : <strong className="pull-band-name">{group.name}</strong>}
        {changes && (
          <Button variant="ghost" size="icon" aria-label={`Remove Section ${group.name}`} title={removeTitle} data-copy-id="pull-sections.remove"
            onClick={() => void changes.remove(group.id)}>
            <X size={14} aria-hidden />
          </Button>
        )}
      </span>
    </>
  );
}

// Add Section: the names every event is offered, those the list already has
// checked, and a box for a name of this event's own.
export function AddPullSection({ list, groups, changes }: { list: PullListKey; groups: readonly PullGroup[]; changes: PullSectionChanges }) {
  const usedHint = useCopy("pull-sections.used.hint", "This list already has it.");
  const own = (name: string) => groups.find((group) => samePullGroupName(group.name, name));
  return (
    <span className="pull-add-section">
      <Dropdown variant="add" aria-label={`Add Section to ${pullListLabels[list]}`} value=""
        summary={<><Plus size={14} aria-hidden /><T id="pull-sections.add">Add Section</T></>}
        options={pullGroupNames.map((name) => ({ value: name, label: name, ...(own(name) && { checked: true, disabled: true, hint: usedHint }) }))}
        creatable={{
          heading: <T id="pull-sections.custom">Custom Name, This Event Only</T>,
          onCreate: (name) => {
            const same = own(name);
            if (same) throw new Error(pullGroupTaken(same.name));
            return name;
          },
        }}
        onValueChange={(name) => void changes.add(list, name)} />
    </span>
  );
}
