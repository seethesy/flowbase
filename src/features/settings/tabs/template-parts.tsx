import { Star } from "lucide-react";
import type { TemplateSummary } from "../../../../shared/document-template";
import { T } from "../../../app/copy";
import { confirmDialog } from "../../../components/shared";
import "./templates.css";

// What Company settings › Company › Templates and Settings › My Templates both show of a
// proposal template, apart from the builder, which My Templates loads when one
// opens.

// One template's state, on its row: Default (with the star) and Live vN, or
// Draft while it has never been published.
export function TemplateTags({ template }: { template: Pick<TemplateSummary, "isDefault" | "liveNumber"> }) {
  return (
    <span className="template-list-tags">
      {template.isDefault && <span className="template-list-default"><Star size={12} aria-hidden /><T id="templates.list.default">Default</T></span>}
      {template.liveNumber
        ? <span className="pill pill--neutral"><T id="templates.list.live" values={{ number: template.liveNumber }}>{"Live v{number}"}</T></span>
        : <span className="pill pill--warning"><T id="templates.list.unpublished">Draft</T></span>}
    </span>
  );
}

export const sureToDeleteTemplate = () =>
  confirmDialog({
    title: <T id="templates.builder.delete.title">Delete this template?</T>,
    body: <T id="templates.builder.delete.body">New From Template won't offer it after this. Proposal versions already made from it don't change.</T>,
    confirmLabel: <T id="templates.builder.delete.confirm">Delete</T>,
    tone: "danger",
  });
