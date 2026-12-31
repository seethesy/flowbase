import type { BeoContent } from "../../../shared/beo";
import { beoPullLine, pullListLabels, pullSections } from "../../../shared/pull-list";
import { T } from "../../app/copy";
import { ErrorText } from "../../components/shared";
import { EventTabName } from "../events/event-tab-change";
import { AddPullSection, isArranged, PullSections, pullSectionChanges, useEventPullLists } from "../events/pull-sections";
import { useAction } from "../events/use-action";
import { Tbd } from "./beo-event-parts";

// The BEO editor's Pull Lists section: Rentals, Bar and Misc with their lines, as
// the BEO prints them. The lines are the event's and read-only here. The sections
// are the event's too, and the people who change them on the event's Pull List
// card do it here the same way.

type Tables = BeoContent["pullTables"];

export function BeoPullSections({ eventId, content, editable, onSaved }: {
  eventId: string;
  content: BeoContent;
  editable: boolean;
  // A section was changed, so the BEO is no longer as it was loaded.
  onSaved: () => void;
}) {
  return editable
    ? <EditedPullLists eventId={eventId} content={content} onSaved={onSaved} />
    : <PullTables tables={content.pullTables} />;
}

function EditedPullLists({ eventId, content, onSaved }: { eventId: string; content: BeoContent; onSaved: () => void }) {
  const list = useEventPullLists(eventId);
  const { error, run } = useAction();
  // Someone who doesn't change the lists isn't sent every one of them.
  if (!list.data?.can.edit) return <><ErrorText message={list.error} /><PullTables tables={content.pullTables} /></>;
  const changes = pullSectionChanges(eventId, run, onSaved);
  const shown = list.data.lists.filter((each) => !each.hidden && (each.lines.length > 0 || each.groups.length > 0));
  return (
    <>
      <ErrorText message={error} />
      <PullTables
        tables={shown.map((each) => ({ list: each.list, sections: pullSections(each).map((section) => ({ ...section, lines: section.lines.map(beoPullLine) })) }))}
        groups={(key) => shown.find((each) => each.list === key)?.groups ?? []}
        changes={changes}
      />
    </>
  );
}

function PullTables({ tables, changes = null, groups }: {
  tables: Tables;
  changes?: ReturnType<typeof pullSectionChanges> | null;
  groups?: (list: Tables[number]["list"]) => { id: string; name: string }[];
}) {
  if (!tables.length)
    return <p className="doc-card-hint"><T id="event-beo.event-beo-section.no-pull-list-yet">No pull list yet. It is built when the event is booked.</T></p>;
  return (
    <div className="structured-beo-part">
      {tables.map(({ list, sections }) => {
        const arranged = isArranged(sections, changes);
        return (
          <section key={list} className="structured-beo-group" aria-label={pullListLabels[list]}>
            <h4 className="doc-label"><EventTabName tab={list} /></h4>
            <div className="pull-table pull-table--beo" data-arranged={arranged || undefined}>
              <div className="pull-columns">
                {arranged && <span />}
                <span className="pull-tick"><T id="beo-pull-sections.pulled">Pulled</T></span>
                <span className="pull-tick"><T id="beo-pull-sections.loaded">Loaded</T></span>
                <span className="pull-count"><T id="event-beo.event-beo-section.qty">Qty</T></span>
                <span><T id="event-beo.event-beo-section.item">Item</T></span>
                <span className="pull-unload"><T id="event-beo.event-beo-section.unload">Unload</T></span>
              </div>
              <PullSections list={list} sections={sections} changes={changes}>
                {(line, handle) => (
                  <>
                    {handle}
                    <Tick name="Pulled" on={line.pulled} />
                    <Tick name="Loaded" on={line.loaded} />
                    <span className="pull-count">{line.tbd || line.quantity === null ? <Tbd /> : line.quantity}</span>
                    <span className="pull-item">{line.name}</span>
                    <span className="pull-unload">{line.unload}</span>
                  </>
                )}
              </PullSections>
              {changes && groups && <AddPullSection list={list} groups={groups(list)} changes={changes} />}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const Tick = ({ name, on }: { name: string; on: boolean }) =>
  <span className="pull-tick" role="img" aria-label={on ? name : `Not ${name}`}>{on ? "☑" : "☐"}</span>;
