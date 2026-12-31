import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { beoOptionalSections, type BeoOptionalSection } from "../../../shared/beo";
import { beoSectionOn } from "../../../shared/beo-document";
import type { StructuredDocument } from "../../../shared/structured-document";
import { scrollMotion } from "../../app/motion";
import { T } from "../../app/copy";
import { Dropdown } from "../../components/ui/Dropdown";
import { bringUnderChips, useSectionFolds } from "../sales/structured-editor/section-folds";
import type { AddedSection } from "./section-places";

const names: Record<BeoOptionalSection, string> = { run_of_show: "Run of the Show", rental_division: "Rental Division List" };

// Add Section: the sections this BEO doesn't have. `onAdd` answers with the id of the
// new section's card, which comes into view when it is on the page.
export function AddSection({ document, editable, onAdd }: { document: StructuredDocument; editable: boolean; onAdd: (section: AddedSection) => string }) {
  const [added, setAdded] = useState<string | null>(null);
  const folds = useSectionFolds();
  const show = folds?.show;
  useEffect(() => {
    if (!added) return undefined;
    const frame = requestAnimationFrame(() => {
      setAdded(null);
      const card = window.document.getElementById(added);
      if (!card) return;
      show?.(added);
      if (show) bringUnderChips(card);
      else card.scrollIntoView?.({ block: "nearest", behavior: scrollMotion() });
      card.querySelector<HTMLElement>("input:not(:disabled), .beo-rows-adds > button, .doc-phone-add")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [added, show]);
  const options = [
    ...beoOptionalSections.filter((one) => !beoSectionOn(document, one)).map((one) => ({ value: one, label: names[one] })),
    ...(document.customSections.length < 30 ? [{ value: "custom", label: "Custom Section" }] : []),
  ];
  return (
    <span className="beo-add-section">
      <Dropdown variant="add" aria-label="Add Section" value="" disabled={!editable || !options.length} options={options}
        summary={<><Plus size={14} aria-hidden /><T id="structured-beo.add-section">Add Section</T></>}
        onValueChange={(section) => { if (section) setAdded(onAdd(section as AddedSection)); }} />
    </span>
  );
}
