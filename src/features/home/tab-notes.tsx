import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { T, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { useResource } from "../../app/useResource";
import { LoadingSkeleton, Section } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { areaNoteKeys, areaNoteKeySchema, areaNoteTab, type AreaNoteKey } from "../../../shared/area-notes";
import { designTabNames, type DesignTab } from "../../../shared/marketing";
import { notesApi } from "../../services/notes";
import { NotesCard } from "../notes/notes-card";

// The Marketing tabs' notes, in one place: the "Tab notes" card at the top of
// Marketing › Notes. It is the Notes card (Company and My notes) of the tab
// its picker names; everyone who sees Marketing reads and writes a tab's
// Company notes. The picker lists every tab with how many notes it holds for
// the reader. It starts on the tab ?note=<tab> asks for, else on the first
// tab that has notes, else on Overview; until the counts say which, it shows
// the card's placeholder, so no tab's notes show and then give way.

const tabName = (key: AreaNoteKey) => designTabNames[areaNoteTab(key) as DesignTab];

export function TabNotes() {
  // The same queries as every notes screen, so a note added or deleted on the
  // card shows in the counts.
  const counts = useResource(["notes", "tabs"], notesApi.tabs);
  const [params] = useSearchParams();
  const asked = areaNoteKeySchema.safeParse(params.get("note") ? `marketing.${params.get("note")}` : "");
  const [picked, setPicked] = useState<AreaNoteKey | null>(asked.success ? asked.data : null);
  const tabLabel = useCopy("tab-notes.tab", "Tab");
  const settled = Boolean(counts.data || counts.error);
  const tab = picked ?? counts.data?.[0]?.key ?? areaNoteKeys[0];
  const title = <T id="tab-notes.title">Tab Notes</T>;
  const held = (key: AreaNoteKey) => {
    const found = counts.data?.find((each) => each.key === key);
    return found ? found.company + found.personal : 0;
  };
  const optionLabel = (key: AreaNoteKey) => (held(key) ? `${tabName(key)} · ${held(key)}` : tabName(key));
  if (!picked && !settled) return <Section title={title}><LoadingSkeleton compact /></Section>;
  return (
    // The card of the tab that shows; another tab's card starts afresh, and the
    // open note saves as it goes.
    <NotesCard key={tab} place={{ kind: "tab", key: tab }} title={title}
      tools={(
        <LayoutItem id="tab-notes.tab" name="Tab">
          <Dropdown aria-label={tabLabel} variant="filter" value={tab}
            options={areaNoteKeys.map((key) => ({ value: key, label: optionLabel(key), text: tabName(key) }))}
            onValueChange={(value) => setPicked(value as AreaNoteKey)} />
        </LayoutItem>
      )} />
  );
}
