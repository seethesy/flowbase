import type { HTMLAttributes } from "react";
import { Dropdown } from "./Dropdown";
import { pipelineLabels, pipelineOptions, type PipelineStatus } from "../../../shared/pipeline";
import { eventStatusLabels, eventStatuses, type EventStatus } from "../../../shared/core-records";
import { LabelT } from "../../app/copy";

// A lead's status or an event's.
type DisplayStatus = PipelineStatus | EventStatus;
const isEventStatus = (status: DisplayStatus): status is EventStatus => (eventStatuses as readonly string[]).includes(status);

export function StatusPill({ status, ...props }: HTMLAttributes<HTMLSpanElement> & { status: DisplayStatus }) {
  return <span {...props} className={["status-pill", `status-pill--${status}`, props.className].filter(Boolean).join(" ")}><StatusText status={status} /></span>;
}

function StatusText({ status }: { status: DisplayStatus }) {
  return isEventStatus(status) ? <EventStatusName status={status} />
    : <LabelT id="labels.pipeline-status" value={status}>{statusLabel(status)}</LabelT>;
}

// An event status's name, the same wording on every screen that shows one. The
// Admin's edit of a name is saved by what it reads: Confirmed is stored as
// `preparation`.
export function EventStatusName({ status }: { status: EventStatus }) {
  return <LabelT id="labels.event-status" value={status === "preparation" ? "confirmed" : status}>{eventStatusLabels[status]}</LabelT>;
}

// The status pill dropdown (colors) on the shared Dropdown.
export const statusPillClass = (status: string) => `status-pill status-pill--${status}`;
export function statusLabel(status: DisplayStatus): string {
  return isEventStatus(status) ? eventStatusLabels[status] : pipelineLabels[status];
}
export function StatusSelect({ value, onChange, options, disabled = false, label = "Status" }: {
  value: DisplayStatus;
  onChange: (value: DisplayStatus) => void;
  options?: readonly DisplayStatus[];
  disabled?: boolean;
  label?: string;
}) {
  const choices: readonly DisplayStatus[] = options ?? pipelineOptions().map((option) => option.value);
  // The current value always shows, even when it isn't one of the choices.
  const all = choices.includes(value) ? choices : [value, ...choices];
  return <Dropdown
    variant="pill"
    aria-label={label}
    disabled={disabled}
    value={value}
    pill={statusPillClass}
    options={all.map((status) => ({ value: status, label: <StatusText status={status} />,
      text: statusLabel(status), disabled: status === value && !choices.includes(value) }))}
    onValueChange={(next) => onChange(next as DisplayStatus)}
  />;
}
