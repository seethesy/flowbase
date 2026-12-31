import type { ReactNode } from "react";
import { DropletOff, Palette, Printer } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { PrintBusy } from "../../components/print/print-document";
import { Dropdown } from "../../components/ui/Dropdown";
import "./beo-print-menu.css";

// How a BEO prints: as its pages look, or in gray and white to save ink.
export type BeoInk = "color" | "black-and-white";

const choice = (icon: ReactNode, name: ReactNode, detail: ReactNode) => (
  <span className="print-choice">{icon}<span>{name}<small>{detail}</small></span></span>
);

// The BEO's Print, on its page and its print page. The choice is made each time and
// kept nowhere.
export function BeoPrintMenu({ busy, disabled, onPrint }: { busy: boolean; disabled?: boolean; onPrint: (ink: BeoInk) => void }) {
  const label = useCopy("beo-print-menu.label", "Print");
  const words = { color: useCopy("beo-print-menu.color", "Color"), gray: useCopy("beo-print-menu.black-and-white", "Black and White") };
  return (
    <Dropdown variant="button" aria-label={label} disabled={disabled} value=""
      summary={<>{busy ? <PrintBusy /> : <Printer size={14} aria-hidden />}<T id="beo-print-menu.label">Print</T></>}
      options={[
        {
          value: "color", text: words.color,
          label: choice(<Palette size={16} aria-hidden />, <T id="beo-print-menu.color">Color</T>, <T id="beo-print-menu.color-detail">The template as it looks here</T>),
        },
        {
          value: "black-and-white", text: words.gray,
          label: choice(<DropletOff size={16} aria-hidden />, <T id="beo-print-menu.black-and-white">Black and White</T>, <T id="beo-print-menu.black-and-white-detail">Gray and white, light on ink</T>),
        },
      ]}
      onValueChange={(ink) => onPrint(ink as BeoInk)} />
  );
}
