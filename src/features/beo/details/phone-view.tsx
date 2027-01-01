import { useState, type ReactNode } from "react";
import { useCopy } from "../../../app/copy";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import "./beo-details.css";

// How a BEO opens on a phone: its Details, or the Document as its pages. The choice
// is kept on the phone, for every BEO.
export type PhoneView = "details" | "document";
const KEY = "flowbase.beo.phone-view";
// Browser storage can be missing or blocked.
const readView = (): PhoneView => {
  try { return window.localStorage.getItem(KEY) === "document" ? "document" : "details"; } catch { return "details"; }
};
const writeView = (view: PhoneView) => {
  try { window.localStorage.setItem(KEY, view); } catch { /* It opens in Details again. */ }
};

export function usePhoneView(): [PhoneView, (view: PhoneView) => void] {
  const [view, setView] = useState(readView);
  return [view, (next) => { writeView(next); setView(next); }];
}

// The switch, with the BEO's file beside it.
export function PhoneViewBar({ view, onChange, children }: { view: PhoneView; onChange: (view: PhoneView) => void; children?: ReactNode }) {
  const label = useCopy("beo-details.view", "Show the BEO As");
  const details = useCopy("beo-details.view.details", "Details");
  const pages = useCopy("beo-details.view.document", "Document");
  return (
    <div className="beo-view-bar">
      <SegmentedControl label={label} value={view} onChange={onChange} options={[{ value: "details", label: details }, { value: "document", label: pages }]} />
      {children}
    </div>
  );
}
