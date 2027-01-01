import { useState } from "react";
import {
  lengthenedPeriod, MAX_DUE_DAYS, MAX_PAYCHECK_DAYS, nextPaycheckDates, payScheduleInputSchema, PERIOD_DAYS, periodLabel, withSchedule,
  type PaySchedule, type PaySettingsSchedule,
} from "../../../../shared/pay-periods";
import { formatBusinessDate } from "../../../../shared/time";
import { T, useCopy } from "../../../app/copy";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, Section } from "../../../components/shared";
import { Dropdown } from "../../../components/ui/Dropdown";
import { paySettingsApi } from "../../../services/pay-settings";
import { SettingsFoot } from "../../settings/settings-form";
import "./compensation.css";

// Pay Schedule: the first day of a two-week period, when its hours are due and
// when its paycheck comes. The next three paycheck dates follow what is typed,
// before it is saved. A change counts from the first period without hours.
export function PayScheduleCard() {
  const schedule = useResource(["pay-settings", "schedule"], paySettingsApi.schedule);
  // The form starts over with what was saved, so the card says that it was.
  const [notice, setNotice] = useState("");
  const title = <T id="settings.compensation.pay-schedule">Pay Schedule</T>;
  if (schedule.error) return <Section title={title}><ErrorText message={schedule.error} /></Section>;
  if (!schedule.data) return <LoadingSkeleton />;
  return <Section title={title}>
    <ScheduleForm key={JSON.stringify(schedule.data)} saved={schedule.data} notice={notice}
      onSaved={() => { setNotice("Pay schedule saved."); schedule.reload(); }} />
  </Section>;
}

// Nothing is guessed: the first day starts empty until someone picks it.
type Draft = { firstDay: string; dueDays: number; paycheckDays: number };
const START: Draft = { firstDay: "", dueDays: 2, paycheckDays: 5 };

const daysAfter = (days: number) => (days === 0 ? "The Day It Ends" : `${days} ${days === 1 ? "Day" : "Days"} After It Ends`);
const dayOptions = (max: number) => Array.from({ length: max + 1 }, (_, days) => ({ value: String(days), label: daysAfter(days) }));

function ScheduleForm({ saved, notice, onSaved }: { saved: PaySettingsSchedule; notice: string; onSaved: () => void }) {
  const edit = usePermissions().can("staff.pay.write");
  const [draft, setDraft] = useState<Draft>(saved.schedule ?? START);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const label = {
    first: useCopy("settings.compensation.first-day", "First Day of a Pay Period"),
    due: useCopy("settings.compensation.hours-due", "Hours Due"),
    paycheck: useCopy("settings.compensation.paycheck-date", "Paycheck Date"),
  };
  const set = (change: Partial<Draft>) => { setError(""); setDraft((current) => ({ ...current, ...change })); };
  const checked = payScheduleInputSchema.safeParse(draft);
  const paycheckError = draft.firstDay && !checked.success ? checked.error.issues.find((issue) => issue.path[0] === "paycheckDays")?.message : undefined;
  const changed = JSON.stringify(draft) !== JSON.stringify(saved.schedule ?? START);
  const save = async () => {
    if (!checked.success) return;
    setSaving(true); setError("");
    try { await paySettingsApi.saveSchedule(checked.data); onSaved(); }
    catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  };
  return <form className="pay-schedule" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <div className="pay-schedule__row">
      <span id="pay-first-day">{label.first}</span>
      <input type="date" aria-labelledby="pay-first-day" value={draft.firstDay} disabled={!edit} onChange={(event) => set({ firstDay: event.target.value })} />
    </div>
    <div className="pay-schedule__row">
      <span><T id="settings.compensation.length">Length</T></span>
      <strong><T id="settings.compensation.two-weeks">2 Weeks</T></strong>
    </div>
    <div className="pay-schedule__row">
      <span id="pay-hours-due">{label.due}</span>
      <Dropdown aria-labelledby="pay-hours-due" disabled={!edit} value={String(draft.dueDays)} options={dayOptions(MAX_DUE_DAYS)}
        onValueChange={(days) => set({ dueDays: Number(days) })} />
    </div>
    <div className="pay-schedule__row">
      <span id="pay-paycheck-date">{label.paycheck}</span>
      <Dropdown aria-labelledby="pay-paycheck-date" disabled={!edit} value={String(draft.paycheckDays)} options={dayOptions(MAX_PAYCHECK_DAYS)}
        aria-invalid={paycheckError ? true : undefined} aria-describedby={paycheckError ? "pay-paycheck-error" : undefined}
        onValueChange={(days) => set({ paycheckDays: Number(days) })} />
      {paycheckError && <p className="pay-schedule__error" id="pay-paycheck-error" role="alert">{paycheckError}</p>}
    </div>
    <SchedulePreview saved={saved} schedule={checked.success ? checked.data : null} changed={changed} />
    {edit && <SettingsFoot save={{ busy: saving, error, notice }} dirty={changed}>
      <Button type="submit" shortcut="save" disabled={!changed || !checked.success || saving}><T id="settings.compensation.save-schedule">Save Schedule</T></Button>
    </SettingsFoot>}
  </form>;
}

// What the values typed mean: the next paycheck dates, the day a change counts
// from, and the period it makes longer.
function SchedulePreview({ saved, schedule, changed }: { saved: PaySettingsSchedule; schedule: PaySchedule | null; changed: boolean }) {
  const versions = schedule && changed ? withSchedule(saved.versions, schedule, saved.changeFrom) : saved.versions;
  const dates = schedule ? nextPaycheckDates(versions, 3) : [];
  const longer = changed && schedule ? lengthenedPeriod(versions, saved.changeFrom) : null;
  return <div className="pay-schedule__preview">
    <span className="pay-quiet"><T id="settings.compensation.next-paychecks">Next Paycheck Dates</T></span>
    <p data-testid="next-paychecks">{dates.length ? dates.map(formatBusinessDate).join(" · ") : "–"}</p>
    {changed && schedule && saved.changeFrom && <p className="pay-quiet" role="status">
      <T id="settings.compensation.counts-from" values={{ date: formatBusinessDate(saved.changeFrom) }}>{"Counts from {date}. Pay periods that already have hours keep their dates."}</T>
      {longer && <>{" "}<T id="settings.compensation.longer-period" values={{ period: periodLabel(longer), days: PERIOD_DAYS }}>{"The pay period {period} is longer than {days} days, so no day is left out."}</T></>}
    </p>}
  </div>;
}
