import { useEffect, useState } from "react";
import { usePhone } from "../../../components/shared/use-phone";
import { hasUnsavedEdits } from "../../unsavedEdits";

const CHECK_MS = 1000;
const TYPED = "input:not([type='checkbox'], [type='radio'], [type='range'], [type='file']), textarea, [contenteditable='true']";
const text = (field: HTMLElement) => ("value" in field ? String(field.value) : (field.textContent ?? "")).trim();
const printing = () => typeof window.matchMedia === "function" && window.matchMedia("print").matches;

// usePhone, but turning the phone doesn't throw away what is being typed. The
// page draws its cards anew on either side of 640px, and a text not saved yet
// lives in its field: while a field someone typed in holds one, or a card has
// unsaved changes, a dialog open or the focus in a field, the page stays drawn
// as it is (both ways of drawing fit both widths). It changes once that is
// saved, sent or cleared. Paper is as wide as it is: printing changes nothing.
export function useSteadyPhone(): boolean {
  const phone = usePhone();
  const [drawn, setDrawn] = useState(phone);
  const [typed] = useState(() => new Set<HTMLElement>());
  useEffect(() => {
    const note = (event: Event) => {
      const field = event.target;
      if (field instanceof HTMLElement && field.matches(TYPED)) typed.add(field);
    };
    document.addEventListener("input", note, true);
    return () => document.removeEventListener("input", note, true);
  }, [typed]);
  useEffect(() => {
    if (phone === drawn) return;
    const change = () => {
      for (const field of typed) if (!field.isConnected || !text(field)) typed.delete(field);
      if (!typed.size && !hasUnsavedEdits() && !printing()) setDrawn(phone);
    };
    change();
    const timer = window.setInterval(change, CHECK_MS);
    return () => window.clearInterval(timer);
  }, [phone, drawn, typed]);
  return drawn;
}
