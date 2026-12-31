import type { ReactNode } from "react";
import type { DocumentSection } from "../../../../shared/proposal-model";
import { T } from "../../../app/copy";
import { useReorder } from "../../sales/structured-editor/editor-chrome";

export type ListedSection = DocumentSection & {
  // Null: it prints nothing.
  page: number | null;
};

// Every section with its page: a press chooses it on the pages, and its handle moves it.
export function SectionList({ sections, chosen, editable, onChoose, onOrder, footer }: {
  sections: ListedSection[];
  chosen: string | null;
  editable: boolean;
  onChoose: (id: string) => void;
  onOrder: (ids: string[]) => void;
  footer?: ReactNode;
}) {
  const reorder = useReorder(sections, editable, (next) => onOrder(next.map(({ id }) => id)));
  return (
    <nav className="doc-layout-sections" aria-label="Sections">
      <h3><T id="layout-mode.sections.title">Sections</T></h3>
      <ol>
        {sections.map((section, index) => {
          const name = section.name || "Untitled Section";
          return (
            <li key={section.id} className={`doc-layout-section-row${section.id === chosen ? " is-chosen" : ""}${section.page === null ? " is-empty" : ""}`} {...reorder.row(index)}>
              {section.fixed ? <span className="doc-layout-handle-room" aria-hidden /> : reorder.handle(index, name)}
              <button type="button" className="doc-layout-section-name" aria-current={section.id === chosen || undefined} onClick={() => onChoose(section.id)}>{name}</button>
              <small className="muted">{section.page === null ? <T id="layout-mode.sections.not-printing">Not Printing</T> : <><span className="sr-only"><T id="layout-mode.sections.page">Page</T> </span>{section.page}</>}</small>
            </li>
          );
        })}
      </ol>
      {footer}
    </nav>
  );
}
