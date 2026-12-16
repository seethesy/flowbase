import type { HTMLAttributes } from "react";
import { Dropdown } from "./Dropdown";
import { pipelineLabels, pipelineOptions, type PipelineStatus } from "../../../shared/pipeline";
import { eventStatusLabels, eventStatuses, internalStatusLabels, isInternalStatus, type EventStatus } from "../../../shared/core-records";
import { LabelT } from "../../app/copy";

// A lead's status or an event's.
type DisplayStatus = PipelineStatus | EventStatus;
const isEventStatus = (status: DisplayStatus): status is EventStatus => (eventStatuses as readonly string[]).includes(status);

export function StatusPill({ status, internal = false, ...props }: HTMLAttributes<HTMLSpanElement> & { status: DisplayStatus; internal?: boolean }) {
  return <span {...props} className={["status-pill", `status-pill--${status}`, props.className].filter(Boolean).join(" ")}><StatusText status={status} internal={internal} /></span>;
}

// An internal event's statuses read Scheduled, Done and Canceled.
function StatusText({ status, internal }: { status: DisplayStatus; internal: boolean }) {
  return internal && isInternalStatus(status)
    ? <LabelT id="labels.internal-status" value={status}>{internalStatusLabels[status]}</LabelT>
    : <LabelT id={isEventStatus(status) ? "labels.event-status" : "labels.pipeline-status"} value={status}>{statusLabel(status)}</LabelT>;
}

// The status pill dropdown (colors) on the shared Dropdown.
export const statusPillClass = (status: string) => `status-pill status-pill--${status}`;
export function statusLabel(status: DisplayStatus): string {
  return isEventStatus(status) ? eventStatusLabels[status] : pipelineLabels[status];
}
export function StatusSelect({ value, onChange, includeEventStages = false, options, disabled = false, label = "Status", internal = false }: {
  value: DisplayStatus;
  // An internal event's own status words.
  internal?: boolean;
  onChange: (value: DisplayStatus) => void;
  includeEventStages?: boolean;
  options?: readonly DisplayStatus[];
  disabled?: boolean;
  label?: string;
}) {
  const choices: readonly DisplayStatus[] = options ?? (includeEventStages
    ? [...eventStatuses]
    : pipelineOptions().map((option) => option.value));
  // The current value always shows, even when it isn't one of the choices.
  const all = choices.includes(value) ? choices : [value, ...choices];
  return <Dropdown
    variant="pill"
    aria-label={label}
    disabled={disabled}
    value={value}
    pill={statusPillClass}
    options={all.map((status) => ({ value: status, label: <StatusText status={status} internal={internal} />,
      text: internal && isInternalStatus(status) ? internalStatusLabels[status] : statusLabel(status), disabled: status === value && !choices.includes(value) }))}
    onValueChange={(next) => onChange(next as DisplayStatus)}
  />;
}
