import type { ReadinessKind } from "../../../shared/readiness";
import { readinessKindLabels } from "../../../shared/recent-changes";
import { LabelT } from "../../app/copy";
import { pillTone, type Tone } from "../../components/shared";

// A readiness check's kind in its own colour, the same on an event's readiness
// questions and where Company Settings sets when that kind starts.
export const readinessKindTones: Record<ReadinessKind, Tone> = {
  responsibility: { text: "--info", fill: "--tone-info-bg" },
  schedule: { text: "--guide-badge-fg", fill: "--guide-badge-bg" },
  resource: { text: "--warning", fill: "--tone-warning-bg" },
  quantity: { text: "--success", fill: "--tone-success-bg" },
  data_gap: { text: "--lead-source-knot-fg", fill: "--lead-source-knot-bg" },
};

export function ReadinessKindChip({ kind }: { kind: ReadinessKind }) {
  return <span className="pill" data-readiness-kind={kind} style={pillTone(readinessKindTones[kind])}>
    <LabelT id="settings.default-settings.readiness-kind" value={kind}>{readinessKindLabels[kind]}</LabelT>
  </span>;
}
