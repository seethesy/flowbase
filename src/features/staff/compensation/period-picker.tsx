import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { periodLabel } from "../../../../shared/pay-periods";
import { companySettingsLink } from "../../../../shared/settings-tabs";
import { formatBusinessDate, withoutYear } from "../../../../shared/time";
import type { PeriodView } from "../../../../shared/work-hours";
import { T, useCopy } from "../../../app/copy";
import { usePermissions } from "../../../app/permissions";
import { Button, EmptyState, Section } from "../../../components/shared";
import { Dropdown } from "../../../components/ui/Dropdown";
import "./compensation.css";

// The pay period on screen, in the address, so a link opens the same one. None is
// the period today is in.
export function usePeriodParam() {
  const [params, setParams] = useSearchParams();
  const period = params.get("period") ?? undefined;
  const setPeriod = (start: string | null) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (start) next.set("period", start); else next.delete("period");
    return next;
  }, { replace: true });
  return [period && /^\d{4}-\d{2}-\d{2}$/.test(period) ? period : undefined, setPeriod] as const;
}

// ‹ Nov 2 – Nov 15, 2026 ›, beside the page's title; on a phone it takes its place.
export function PeriodPicker({ view, onChange, children }: { view: PeriodView | null | undefined; onChange: (start: string | null) => void; children?: ReactNode }) {
  const label = {
    period: useCopy("compensation.period", "Pay Period"),
    previous: useCopy("compensation.previous-period", "Previous Pay Period"),
    next: useCopy("compensation.next-period", "Next Pay Period"),
  };
  if (!view) return null;
  const go = (start: string | null) => onChange(start === view.current ? null : start);
  return <div className="pay-period">
    <Button variant="ghost" size="icon" aria-label={label.previous} title={label.previous} disabled={!view.previous} onClick={() => go(view.previous)}>
      <ChevronLeft size={18} aria-hidden="true" />
    </Button>
    <Dropdown variant="button" className="pay-period__choice" aria-label={label.period} value={view.period.start} onValueChange={go}
      summary={<><CalendarDays size={16} aria-hidden="true" />{periodLabel(view.period)}</>}
      options={view.choices.map((period) => ({ value: period.start, label: periodLabel(period), text: periodLabel(period) }))} />
    <Button variant="ghost" size="icon" aria-label={label.next} title={label.next} disabled={!view.next} onClick={() => go(view.next)}>
      <ChevronRight size={18} aria-hidden="true" />
    </Button>
    {children}
  </div>;
}

export function DuePill({ view }: { view: PeriodView }) {
  return <span className="pill pill--warning"><T id="compensation.due" values={{ date: withoutYear(formatBusinessDate(view.period.dueDate)) }}>{"Due {date}"}</T></span>;
}

// Before anyone has set the pay schedule there are no periods to show: the page's
// main card says so.
export const NoScheduleCard = ({ title }: { title: ReactNode }) => <Section title={title}><NoSchedule /></Section>;
export function NoSchedule() {
  const sets = usePermissions().can("staff.pay.write");
  return <EmptyState icon={CalendarDays} title={<T id="compensation.no-schedule">Pay periods aren't set up yet.</T>}
    action={sets ? { label: <T id="compensation.set-schedule">Set the Pay Schedule</T>, to: companySettingsLink("compensation") } : undefined} />;
}
