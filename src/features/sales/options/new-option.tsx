import { useState } from "react";
import type { ProposalOption, ProposalOptions } from "../../../../shared/proposal-options";
import { T, useCopy } from "../../../app/copy";
import { AddField, FormDrawer, MissingBanner, RequiredGroup, RequiredStatus, useRequiredFields } from "../../../components/shared";
import { created } from "../../../components/shared/created";
import { Dropdown } from "../../../components/ui/Dropdown";
import { proposalsApi } from "../../../services/proposals";

const CURRENT = "current";

// New Option: its name, and what it starts as a copy of: the current version, or
// the option on screen.
export function NewOptionForm({ proposalId, number, viewed, onClose, onCreated }: {
  proposalId: string;
  // The current version's.
  number: number;
  viewed: ProposalOption | undefined;
  onClose: () => void;
  onCreated: (view: ProposalOptions) => void;
}) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState(CURRENT);
  const [error, setError] = useState("");
  const required = useRequiredFields({ name: Boolean(name.trim()) });
  const label = {
    from: useCopy("proposal-options.new.from", "Copy From"),
    current: useCopy("proposal-options.current", "Current · v{number}", { number }),
  };
  const create = async () => {
    setError("");
    if (!required.attempt()) return;
    try {
      const view = await proposalsApi.createOption(proposalId, { name: name.trim(), ...(from !== CURRENT && { from }) });
      return created({ lead: <T id="proposal-options.added">Option added</T>, name: name.trim(), id: view.comparison?.optionId, done: () => onCreated(view) });
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <FormDrawer add onClose={onClose} onSubmit={create} error={error}
      title={<T id="proposal-options.new.title">New Option</T>}
      titleHint={<T id="proposal-options.new.hint">A copy to try changes on. The proposal stays as it is until you apply the option.</T>}
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="proposal-options.new.create">Create Option</T>} cancelLabel={<T id="proposal-options.new.cancel">Cancel</T>}>
      {required.tried && <MissingBanner count={required.missing.length} />}
      <RequiredGroup>
        <AddField label={<T id="proposal-options.name">Name</T>} htmlFor="new-option-name" required errorId="new-option-name-error"
          error={required.shows("name") ? <T id="proposal-options.new.name-missing">Give the option a name.</T> : undefined}>
          <input id="new-option-name" value={name} maxLength={80} autoFocus aria-required="true" aria-invalid={required.shows("name") || undefined}
            aria-describedby={required.shows("name") ? "new-option-name-error" : undefined} onChange={(event) => setName(event.target.value)} />
        </AddField>
        {viewed && (
          <AddField label={label.from}>
            <Dropdown aria-label={label.from} value={from} onValueChange={setFrom} options={[
              { value: CURRENT, label: label.current, text: label.current },
              { value: viewed.id, label: viewed.name, text: viewed.name },
            ]} />
          </AddField>
        )}
      </RequiredGroup>
    </FormDrawer>
  );
}
