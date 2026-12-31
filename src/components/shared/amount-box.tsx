import { useState } from "react";
import { dollarsToCents, formatCents } from "../../../shared/payments";
import { SaveOnBlur } from "./save-on-blur";
import "./amount-box.css";

export const BAD_AMOUNT = "Enter an amount in dollars, like 1,250.00.";

// A dollar box that saves when it loses focus. Clearing it saves null; text
// that isn't an amount is refused and stays for the person to fix.
export function AmountBox({ cents, onSave, onInvalid, ...props }: {
  cents: number | null;
  onSave: (cents: number | null) => void;
  onInvalid: () => void;
  "aria-label": string;
  placeholder?: string;
  "data-copy-id"?: string;
}) {
  // A save that leaves the amount as it was draws the box again, so it shows
  // the amount and not what was typed ("250" for "$250.00").
  const [round, setRound] = useState(0);
  return <SaveOnBlur key={round} {...props} className="amount-box" value={cents === null ? "" : formatCents(cents)}
    onSave={(text) => {
      const next = text ? dollarsToCents(text) : null;
      if (text && (next === null || next < 0)) return onInvalid();
      setRound((count) => count + 1);
      onSave(next);
    }} />;
}
