import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { MoreHorizontal, Plus, Scale, Users } from "lucide-react";
import { MAX_OPTIONS, type ProposalOption, type ProposalOptions } from "../../../../shared/proposal-options";
import { proposalPath } from "../../../../shared/proposals";
import { Plural, T } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { LayoutItem } from "../../../app/live-edit/layout-row";
import { TrailBackLink } from "../../../app/navigation-trail";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { Button, confirmDialog, EmptyState, ErrorText, PageHeader, RecordBubble, Section, showToast } from "../../../components/shared";
import { markCreated } from "../../../components/shared/created";
import { promptDialog } from "../../../components/shared/dialog";
import { RecordPlaceholder } from "../../../components/shared/record-placeholder";
import { Dropdown } from "../../../components/ui/Dropdown";
import { RoundCheck } from "../../../components/ui/round-check";
import { proposalsApi } from "../../../services/proposals";
import { ComparisonTable } from "./comparison-table";
import { NewOptionForm } from "./new-option";
import { OptionCards } from "./option-cards";
import { optionsKey, showOptions } from "./options-view";
import "./options.css";

// Compare Options (/proposals/:id/options): a lead's proposal beside what-if
// copies of it, one at a time (?option=). Nothing here changes the proposal.

const columns = { above: ["options"], columns: [["comparison"]] };
const placeholderCards = [
  { id: "options", name: "Options", h: 5 },
  { id: "comparison", name: "Comparison", h: 24 },
];
const NAME_MAX = 80;

export function ProposalOptionsPage() {
  const { id = "" } = useParams();
  return <OptionsOfProposal key={id} id={id} />;
}

function OptionsOfProposal({ id }: { id: string }) {
  const { can } = usePermissions();
  const [params, setParams] = useSearchParams();
  const asked = params.get("option");
  const page = useResource(optionsKey(id, asked), () => proposalsApi.options(id, asked), { keepPrevious: true });
  const [changesOnly, setChangesOnly] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const back = <TrailBackLink to={proposalPath(id)}><T id="proposal-options.back">← Back to the Proposal</T></TrailBackLink>;
  if (page.error) return <>{back}<ErrorText message={page.error} /></>;
  const view = page.data;
  if (!view) return <RecordPlaceholder pageKey="proposals.options" columns={columns} cards={placeholderCards} />;

  const { current, options, comparison, closed } = view;
  const chosen = options.find((option) => option.id === asked) ?? options.at(0);
  const compared = options.find((option) => option.id === comparison?.optionId);
  const mayChange = can("proposals.write") && !closed;
  const choose = (optionId: string | undefined) => setParams(optionId ? { option: optionId } : {}, { replace: true });

  // A change answers the page as it is after it.
  const run = async (change: () => Promise<ProposalOptions>) => {
    setError("");
    setBusy(true);
    try {
      const after = await change();
      showOptions(after);
      return after;
    } catch (cause) {
      setError((cause as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const rename = async (option: ProposalOption) => {
    const name = await promptDialog({
      title: <T id="proposal-options.rename.title">Rename Option</T>,
      confirmLabel: <T id="proposal-options.rename.save">Save</T>,
      input: { label: <T id="proposal-options.name">Name</T>, ariaLabel: "Name", maxLength: NAME_MAX, required: true, line: true, value: option.name },
    });
    if (name && name !== option.name) await run(() => proposalsApi.renameOption(id, option.id, name));
  };
  const duplicate = async (option: ProposalOption) => {
    const name = `Copy of ${option.name}`.slice(0, NAME_MAX);
    const made = (await run(() => proposalsApi.createOption(id, { name, from: option.id })))?.comparison?.optionId;
    if (!made) return;
    markCreated(made);
    choose(made);
    showToast({ check: true, lead: <T id="proposal-options.added">Option added</T>, text: name });
  };
  const restore = async (option: ProposalOption) => {
    if (await run(() => proposalsApi.restoreOption(id, option.id))) choose(option.id);
  };
  const remove = async (option: ProposalOption) => {
    const sure = await confirmDialog({
      title: <T id="proposal-options.delete.title" values={{ name: option.name }}>{"Delete {name}?"}</T>,
      body: <p><T id="proposal-options.delete.body">The proposal and its versions stay as they are.</T></p>,
      confirmLabel: <T id="proposal-options.delete.confirm">Delete</T>,
      tone: "danger",
    });
    if (!sure) return;
    const after = await run(() => proposalsApi.removeOption(id, option.id));
    if (!after) return;
    if (option.id === chosen?.id) choose(after.comparison?.optionId);
    showToast({ lead: <T id="proposal-options.deleted">Deleted</T>, text: option.name, undo: () => void restore(option) });
  };
  const menu = (option: ProposalOption) => mayChange && (
    <Dropdown variant="button" className="option-card__menu" aria-label={`Actions for ${option.name}`} value="" disabled={busy}
      summary={<MoreHorizontal size={16} aria-hidden />}
      options={[
        { value: "rename", label: <T id="proposal-options.menu.rename">Rename</T>, text: "Rename" },
        { value: "duplicate", label: <T id="proposal-options.menu.duplicate">Duplicate</T>, text: "Duplicate", disabled: options.length >= MAX_OPTIONS },
        { value: "delete", label: <T id="proposal-options.menu.delete">Delete</T>, text: "Delete", danger: true },
      ]}
      onValueChange={(choice) => void (choice === "rename" ? rename(option) : choice === "duplicate" ? duplicate(option) : remove(option))} />
  );
  const newOption = <><Plus size={14} aria-hidden /><T id="proposal-options.new">New Option</T></>;

  return (
    <>
      {back}
      <PageHeader pageKey="proposals.options" title={<T id="proposal-options.title">Compare Options</T>} belowTitle={
        <div className="option-facts">
          {can("leads.read") ? <RecordBubble kind="lead" id={view.lead.id}>{view.lead.name}</RecordBubble> : <span className="option-fact">{view.lead.name}</span>}
          {current && current.guestCount !== null && (
            <span className="option-fact"><Users size={14} aria-hidden /><Plural id="proposal-options.guests" count={current.guestCount} one="{count} guest" other="{count} guests" /></span>
          )}
          {current && <RecordBubble kind="proposal" id={id}><T id="proposal-options.baseline" values={{ number: current.number }}>{"Baseline: Proposal v{number}"}</T></RecordBubble>}
        </div>
      }>
        {mayChange && (
          <LayoutItem id="proposal-options.new-option" name="New Option">
            <Button variant="outline" disabled={busy || options.length >= MAX_OPTIONS} onClick={() => setAdding(true)}>{newOption}</Button>
          </LayoutItem>
        )}
      </PageHeader>
      <ErrorText message={error} />
      {closed && <p role="note" className="option-closed">{closed}</p>}
      {adding && current && (
        <NewOptionForm proposalId={id} number={current.number} viewed={chosen} onClose={() => setAdding(false)}
          onCreated={(after) => { setAdding(false); showOptions(after); choose(after.comparison?.optionId); }} />
      )}
      <PageGrid pageKey="proposals.options" columns={columns} blockIds={["options", "comparison"]}>
        <Block id="options" name="Options" h={5}>
          <OptionCards view={view} chosen={chosen?.id ?? null} onChoose={choose} menu={menu} />
        </Block>
        <Block id="comparison" name="Comparison" h={24}>
          <Section title={<T id="proposal-options.comparison">Comparison</T>} action={comparison && (
            <LayoutItem id="proposal-options.changes-only" name="Changes Only">
              <label className="checkbox-filter">
                <RoundCheck role="switch" checked={changesOnly} onChange={(event) => setChangesOnly(event.target.checked)} />
                <T id="proposal-options.changes-only">Changes Only</T>
              </label>
            </LayoutItem>
          )}>
            {comparison && compared && current ? (
              <>
                <ComparisonTable comparison={comparison} number={current.number} name={compared.name} changesOnly={changesOnly} pending={compared.id !== chosen?.id} />
                <div className="option-footer">
                  <p className="muted"><T id="proposal-options.note">Saved as a draft option · not sent, not on the BEO</T></p>
                </div>
              </>
            ) : (
              <EmptyState icon={Scale} title={<T id="proposal-options.empty">No options yet. Make one to see what a change would cost.</T>}
                action={mayChange ? { label: newOption, onClick: () => setAdding(true) } : undefined} />
            )}
          </Section>
        </Block>
      </PageGrid>
    </>
  );
}
