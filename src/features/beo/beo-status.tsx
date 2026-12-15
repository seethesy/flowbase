import type { HTMLAttributes } from "react";
import { beoStatusLabels, type BeoStatus } from "../../../shared/beo";
import { LabelT } from "../../app/copy";
import { Dropdown } from "../../components/ui/Dropdown";
import "./beo-status.css";

// A BEO's Status as the colored bubble: Working on,
// Waiting for approval, Approved.
const pillClass = (status: string) => `status-pill status-pill--beo-${status}`;

export function BeoStatusPill({ status, ...props }: HTMLAttributes<HTMLSpanElement> & { status: BeoStatus }) {
  return <span {...props} className={[pillClass(status), props.className].filter(Boolean).join(" ")}>
    <LabelT id="labels.beo-status" value={status}>{beoStatusLabels[status]}</LabelT>
  </span>;
}

// The header's Status dropdown. A choice the viewer can't make is greyed out:
// Waiting for approval asks for approval, Approved approves.
export function BeoStatusSelect({ value, choices, onChange }: {
  value: BeoStatus;
  choices: readonly BeoStatus[];
  onChange: (status: BeoStatus) => void;
}) {
  const all: BeoStatus[] = ["working_on", "pending_approval", "approved"];
  return <Dropdown
    variant="pill"
    aria-label="BEO status"
    value={value}
    pill={pillClass}
    options={all.map((status) => ({
      value: status,
      label: <LabelT id="labels.beo-status" value={status}>{beoStatusLabels[status]}</LabelT>,
      text: beoStatusLabels[status],
      disabled: status !== value && !choices.includes(status),
    }))}
    onValueChange={(next) => next !== value && onChange(next as BeoStatus)}
  />;
}
