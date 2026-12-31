import type { RateColor } from "../../../../shared/pay-rates";
import { formatCents } from "../../../../shared/payments";
import { T } from "../../../app/copy";
import "./compensation.css";

export const rateChipClass = (color: string) => `rate-chip rate-chip--${color}`;

// A pay rate in its position's color. Without one it says so, in grey.
export function RateChip({ cents, color, suffix }: { cents: number | null; color: RateColor | null; suffix?: string }) {
  return <span className={rateChipClass(cents === null || !color ? "none" : color)}>
    {cents === null ? <T id="compensation.no-rate">No Rate</T> : <>{formatCents(cents)}{suffix}</>}
  </span>;
}
