import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CircleCheck } from "lucide-react";
import type { SalespersonRef } from "../../../shared/core-records";
import type { Lead } from "../../../shared/leads";
import { Plural, T, useCopy } from "../../app/copy";
import { mapRecords, optimistic } from "../../app/optimistic";
import { OWN_SOUND, playSound } from "../../app/sounds";
import { ErrorText, SearchInput } from "../../components/shared";
import { RoundCheck } from "../../components/ui/round-check";
import { leadsApi } from "../../services/leads";
import "./lead-selection.css";

const on = (lead: Lead, id: string) => (lead.salespeople ?? []).some((person) => person.id === id);
const withPerson = (lead: Lead, person: SalespersonRef, add: boolean): Lead => {
  if (on(lead, person.id) === add) return lead;
  const salespeople = add ? [...(lead.salespeople ?? []), person] : (lead.salespeople ?? []).filter((each) => each.id !== person.id);
  return { ...lead, salespeople, assignedSalespersonId: salespeople[0]?.id ?? null };
};

// The selection bar's Salespeople panel: who may be a salesperson, ticked when
// on every selected lead and partly ticked when on some. A tick adds the person
// to every selected lead and unticking takes them off, saved at once; everyone
// else stays as they are on each lead. The table shows the change with the tick,
// and both go back when the save is refused.
export function SelectedSalespeople({ leads, people, fail, onOpen, onClose }: {
  // The selected leads as the table shows them.
  leads: readonly Lead[];
  people: readonly SalespersonRef[];
  // Says under the bar what the panel can't once it has closed.
  fail: (message: string) => void;
  onOpen: () => void;
  // After the panel closes and its last save ends; `changed`: something was saved.
  onClose: (changed: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [savedTo, setSavedTo] = useState(0);
  const [refused, setRefused] = useState("");
  const placeholder = useCopy("leads.selection.search-salespeople", "Search salespeople");
  const notSaved = useCopy("leads.selection.not-saved", "The change was not saved. {reason}");
  // Someone on a selected lead who can no longer be a salesperson is listed too, to be taken off.
  const [had] = useState(() => leads.flatMap((lead) => lead.salespeople ?? []));
  const listed = [...new Map([...people, ...had].map((person) => [person.id, person])).values()];
  const typed = query.trim().toLowerCase();
  const matches = listed.filter((person) => person.name.toLowerCase().includes(typed));

  const saves = useRef<Promise<unknown>>(Promise.resolve());
  const changed = useRef(false);
  const parent = useRef({ fail, onOpen, onClose });
  parent.current = { fail, onOpen, onClose };
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    parent.current.onOpen();
    return () => {
      open.current = false;
      void saves.current.then(() => { if (!open.current) parent.current.onClose(changed.current); });
    };
  }, []);

  const pick = async (person: SalespersonRef, add: boolean) => {
    const ids = leads.map((lead) => lead.id);
    setRefused("");
    parent.current.fail("");
    try {
      await optimistic({
        queries: { queryKey: ["leads", "table"] },
        queue: "lead-salespeople",
        apply: (data) => mapRecords<Lead>(data, new Set(ids), (lead) => withPerson(lead, person, add)),
        save: () => leadsApi.changeSalesperson(ids, person.id, add),
        // Only what the change touches: the answer leaves out what a list adds to a lead.
        commit: (data, saved) => {
          const answer = new Map(saved.map((lead) => [lead.id, lead]));
          return mapRecords<Lead>(data, new Set(answer.keys()), (lead) => {
            const { salespeople, assignedSalespersonId, updatedAt } = answer.get(lead.id)!;
            return { ...lead, salespeople, assignedSalespersonId, updatedAt };
          });
        },
      });
      changed.current = true;
      setSavedTo(ids.length);
      playSound("save");
    } catch (cause) {
      const said = notSaved.replace("{reason}", (cause as Error).message);
      setSavedTo(0);
      setRefused(said);
      if (!open.current) parent.current.fail(said);
    }
  };
  // ↑ and ↓ move between the search box and the ticks.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const stops = [...event.currentTarget.querySelectorAll("input")];
    const at = stops.indexOf(document.activeElement as HTMLInputElement);
    event.preventDefault();
    stops[Math.min(stops.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };
  return (
    <div className="selected-salespeople" onKeyDown={onKeyDown}>
      <SearchInput autoFocus value={query} onChange={setQuery} placeholder={placeholder} copyId="leads.selection.search-salespeople" />
      <ul>
        {matches.map((person) => {
          const count = leads.filter((lead) => on(lead, person.id)).length;
          const every = count === leads.length;
          return (
            <li key={person.id}>
              <label {...{ [OWN_SOUND]: "" }}>
                <RoundCheck checked={every} indeterminate={count > 0 && !every}
                  onChange={() => { saves.current = Promise.allSettled([saves.current, pick(person, !every)]); }} />
                <span className="selected-salespeople__name">{person.name}</span>
                {leads.every((lead) => lead.salespeople?.[0]?.id === person.id) &&
                  <small><T id="leads.selection.lead-salesperson">Lead Salesperson</T></small>}
              </label>
            </li>
          );
        })}
      </ul>
      {!matches.length && <p className="muted">{listed.length
        ? <T id="events.salespeople.no-match">No one by that name.</T>
        : <T id="events.salespeople.none">No one can be a salesperson yet.</T>}</p>}
      <footer>
        <ErrorText message={refused} />
        <span role="status">
          {!refused && (savedTo
            ? <span className="selected-salespeople__saved"><CircleCheck size={14} aria-hidden="true" /><Plural id="leads.selection.saved" count={savedTo} one="Saved to {count} lead" other="Saved to {count} leads" /></span>
            : <T id="leads.selection.saves-as-you-pick">Changes save as you pick</T>)}
        </span>
      </footer>
    </div>
  );
}
