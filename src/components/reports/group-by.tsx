import { T, useCopy } from "../../app/copy";
import { Dropdown } from "../ui/Dropdown";

// What a report's rows are, on the card's `controls`: "Group By" and the choices.
export function GroupBy<K extends string>({ value, options, onChange }: {
  value: K;
  options: readonly { value: K; label: string }[];
  onChange: (value: K) => void;
}) {
  const label = useCopy("shared.group-by.label", "Group By");
  return (
    <label className="report-group-by">
      <span aria-hidden="true"><T id="shared.group-by.label">Group By</T></span>
      <Dropdown variant="filter" aria-label={label} value={value} options={options.map((option) => ({ ...option, text: option.label }))}
        onValueChange={(next) => onChange(next as K)} />
    </label>
  );
}
