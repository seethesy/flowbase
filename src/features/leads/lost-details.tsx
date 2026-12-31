import { useId, useState, type InputHTMLAttributes } from "react";
import { canReadField } from "../../../shared/fields";
import type { Lead, LostDetails } from "../../../shared/leads";
import { Plural, T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, FormField } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { leadsApi } from "../../services/leads";
import { ListSelect } from "../common/list-fields";
import { BAD_LOST_BUDGET, badLostBudget, lostChanges, lostDraft, type LostDraft } from "./lead-edit";
import type { LeadMoveAnswers, LostTarget } from "./lead-move";

// What is known of a lost lead, asked when it is marked Lost and shown on its
// page: a reason from the Lost reasons list, the competitor it went to, the
// budget the client had, and a note.

type BoxProps = { value: string; onChange: (value: string) => void };

// Any name, with the ones entered on other leads offered.
export function CompetitorBox({ value, onChange }: BoxProps) {
  const list = useId();
  const known = useResource(["lead-competitors"], leadsApi.competitors, { reference: true }).data ?? [];
  return <>
    <input aria-label="Competitor" maxLength={200} autoComplete="off" list={list} value={value} onChange={(event) => onChange(event.target.value)} />
    <datalist id={list}>{known.map((name) => <option key={name} value={name} />)}</datalist>
  </>;
}
export const LostBudgetBox = ({ value, onChange, ...input }: BoxProps & Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> & { "aria-label": string }) =>
  <input {...input} inputMode="decimal" maxLength={20} placeholder="$0.00" value={value} onChange={(event) => onChange(event.target.value)} />;

// "Mark <name> as Lost?". One lead starts from what it has of an earlier loss,
// and a field emptied here is emptied on it; several start empty, and a field
// left empty stays as each has it. A refused save shows here, with everything
// typed still in place.
export function LostForm({ target, onCancel, onSave }: { target: LostTarget; onCancel: () => void; onSave: (answers: LeadMoveAnswers) => Promise<void> }) {
  const { actor } = usePermissions();
  const lead = "lead" in target ? target.lead : null;
  const [before] = useState(() => lostDraft(lead));
  const [draft, setDraft] = useState(before);
  const [error, setError] = useState("");
  const [badBudget, setBadBudget] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof LostDraft) => (value: string) => setDraft((current) => ({ ...current, [key]: value }));
  // Fields the Admin made unavailable aren't asked, nor is the budget unless this
  // person may see it on every one of the leads.
  const leads: readonly Partial<Lead>[] = "leads" in target ? target.leads : [target.lead ?? {}];
  const asks = (key: keyof LostDetails) => actor !== null && leads.every((each) => canReadField(actor, "leads", key, each));
  return (
    <Dialog open onClose={onCancel} role="alertdialog" size="md"
      title={"leads" in target
        ? <Plural id="events.confirm-lost.title-many" count={target.leads.length} one="Mark {count} record as Lost?" other="Mark {count} records as Lost?" />
        : <T id="events.confirm-lost.title" values={{ name: target.name }}>{"Mark {name} as Lost?"}</T>}
      description={"leads" in target
        ? <T id="lead-move.lost.optional-many">Every field is optional. What you enter goes on all of them.</T>
        : <T id="lead-move.lost.optional">Every field is optional, and can be changed later on the lead.</T>}
      actions={<>
        <Button variant="outline" type="button" onClick={onCancel}><T id="events.confirm-lost.cancel">Cancel</T></Button>
        <Button type="submit" form="lead-lost-form" disabled={busy}><T id="events.confirm-lost.mark-lost">Mark Lost</T></Button>
      </>}>
      <form id="lead-lost-form" className="lead-move-form" onSubmit={async (event) => {
        event.preventDefault();
        const bad = badLostBudget(draft);
        setBadBudget(bad);
        setError(bad ? BAD_LOST_BUDGET : "");
        if (bad) return;
        setBusy(true);
        try { await onSave({ reason: draft.lostReason.trim(), lost: lostChanges(before, draft) }); }
        catch (cause) { setError((cause as Error).message); }
        finally { setBusy(false); }
      }}>
        {asks("lostCategory") && <FormField label={<T id="lead-move.lost.reason">Reason</T>}>
          <ListSelect label="Reason" list="lost_reason" value={draft.lostCategory} onChange={set("lostCategory")} />
        </FormField>}
        {asks("lostCompetitor") && <FormField label={<T id="lead-move.lost.competitor">Competitor</T>}>
          <CompetitorBox value={draft.lostCompetitor} onChange={set("lostCompetitor")} />
        </FormField>}
        {asks("lostBudgetCents") && <FormField label={<T id="lead-move.lost.budget">Budget</T>}>
          <LostBudgetBox aria-label="Budget" aria-invalid={badBudget || undefined} value={draft.lostBudget} onChange={(value) => { setBadBudget(false); setError(""); set("lostBudget")(value); }} />
        </FormField>}
        {asks("lostReason") && <FormField label={<T id="lead-move.lost.note">Note</T>}>
          <textarea aria-label="Note" rows={3} maxLength={1000} value={draft.lostReason} onChange={(event) => set("lostReason")(event.target.value)} />
        </FormField>}
        <ErrorText message={error} />
      </form>
    </Dialog>
  );
}
