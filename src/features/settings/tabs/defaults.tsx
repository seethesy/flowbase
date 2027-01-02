import { AlarmClock, CircleCheckBig, ClipboardList, CreditCard, ListTodo, Package, Timer, type LucideIcon } from "lucide-react";
import { Dropdown } from "../../../components/ui/Dropdown";
import { PeoplePicker } from "../../../components/ui/people-picker";
import { FormField, Section, type Tone } from "../../../components/shared";
import { useResource } from "../../../app/useResource";
import { T, useCopy } from "../../../app/copy";
import { timeIntervalChoices } from "../../../../shared/settings";
import type { ReadinessKind } from "../../../../shared/readiness";
import { staffApi } from "../../../services/staff";
import { ReadinessKindChip } from "../../common/readiness-kind";
import type { NumberKey } from "../defaults-draft";
import { SettingsForm, UnitField } from "../settings-form";
import { SettingsFieldBox, SettingsFields } from "../settings-fields";
import { useDefaultsCard } from "../use-defaults-card";

// Company settings › Company › Defaults: one card per subject, each with its own
// draft and Save (use-defaults-card.ts). A card's icon is in a colour of its own,
// so the page isn't one grey block; the title says the same in words.
export const defaultsCardIcons = {
  tasks: { icon: ListTodo, tone: { text: "--success", fill: "--tone-success-bg" } },
  rentals: { icon: Package, tone: { text: "--warning", fill: "--tone-warning-bg" } },
  "time-tracking": { icon: Timer, tone: { text: "--info", fill: "--tone-info-bg" } },
  reminders: { icon: AlarmClock, tone: { text: "--guide-badge-fg", fill: "--guide-badge-bg" } },
  readiness: { icon: CircleCheckBig, tone: { text: "--status-p_creation-fg", fill: "--status-p_creation-bg" } },
  beo: { icon: ClipboardList, tone: { text: "--doc-beo-fg", fill: "--doc-beo-bg" } },
  "payment-terms": { icon: CreditCard, tone: { text: "--lead-source-knot-fg", fill: "--lead-source-knot-bg" } },
} as const satisfies Record<string, { icon: LucideIcon; tone: Tone }>;

const days = <T id="settings.default-settings.unit-days">days</T>;
const hours = <T id="settings.default-settings.unit-hours">hours</T>;
const minutes = <T id="settings.default-settings.unit-minutes">minutes</T>;

type DefaultsForm = ReturnType<typeof useDefaultsCard>;
const number = ({ draft, set }: DefaultsForm, key: NumberKey) =>
  ({ value: draft[key], onChange: (value: string) => set(key, value) });

export function DefaultsCards() {
  return <div className="settings-cards">
    <TasksCard />
    <RentalsCard />
    <TimeTrackingCard />
    <RemindersCard />
    <ReadinessCard />
    <BeoCard />
    <PaymentTermsCard />
  </div>;
}

function TasksCard() {
  const form = useDefaultsCard("tasks");
  const { draft, set } = form;
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true });
  const specificManagersLabel = useCopy("settings.default-settings.specific-task-managers", "Specific Task Managers");
  return <Section title={<T id="settings.defaults.tasks">Tasks</T>} icon={defaultsCardIcons.tasks} collapsible>
    <SettingsForm name="Tasks" rowKey="defaults-tasks" save={form.save} dirty={form.dirty} onSubmit={(event) => form.submit(event, "Task defaults saved.")}>
      <SettingsFields cardKey="tasks"><div className="settings-grid settings-grid--short">
        <SettingsFieldBox id="default-task-managers"><FormField label={<T id="settings.default-settings.default-task-managers">Default Task Managers</T>}
          hint={<T id="settings.default-settings.default-task-managers-hint">Who manages a new task when nobody else is chosen for it.</T>}>
          <Dropdown value={draft.defaultTaskManagers.mode} onChange={(event) => set("defaultTaskManagers", event.target.value === "all_admins" ? { mode: "all_admins", userIds: [] } : { mode: "people", userIds: [] })}>
            <option value="all_admins"><T id="settings.default-settings.all-admins">All Admins</T></option>
            <option value="people"><T id="settings.default-settings.specific-people">Specific People</T></option>
          </Dropdown>
        </FormField></SettingsFieldBox>
        {draft.defaultTaskManagers.mode === "people" && (
          <SettingsFieldBox id="choose-task-managers"><FormField label={<T id="settings.default-settings.choose-task-managers">Choose Task Managers</T>}
            hint={<T id="settings.default-settings.choose-task-managers-hint">The Admins who manage new tasks by default.</T>}>
            <PeoplePicker staff={staff.data ?? []} kind="managers" label={specificManagersLabel}
              value={draft.defaultTaskManagers.userIds}
              onChange={(userIds) => set("defaultTaskManagers", { mode: "people", userIds })} />
          </FormField></SettingsFieldBox>
        )}
        <SettingsFieldBox id="hide-completed-tasks"><UnitField {...number(form, "hideCompletedTasksAfterDays")} max={90} unit={days}
          label={<T id="settings.default-settings.hide-completed-tasks">Hide Completed Tasks After</T>}
          hint={<T id="settings.default-settings.hide-completed-tasks-hint">Completed tasks stay on the dashboard for this many days, from 0 to 90.</T>} /></SettingsFieldBox>
      </div></SettingsFields>
    </SettingsForm>
  </Section>;
}

function RentalsCard() {
  const form = useDefaultsCard("rentals");
  return <Section title={<T id="settings.defaults.rentals">Rentals</T>} icon={defaultsCardIcons.rentals} collapsible>
    <SettingsForm name="Rentals" rowKey="defaults-rentals" save={form.save} dirty={form.dirty} onSubmit={(event) => form.submit(event, "Rental defaults saved.")}>
      <SettingsFields cardKey="rentals"><div className="settings-grid settings-grid--short">
        <SettingsFieldBox id="rental-buffer-before"><UnitField {...number(form, "rentalBufferDaysBefore")} max={30} unit={days}
          label={<T id="settings.default-settings.rental-buffer-days-before">Hold Before the Event</T>}
          hint={<T id="settings.default-settings.rental-buffer-days-before-hint">Days a rental is held before its event.</T>} /></SettingsFieldBox>
        <SettingsFieldBox id="rental-buffer-after"><UnitField {...number(form, "rentalBufferDaysAfter")} max={30} unit={days}
          label={<T id="settings.default-settings.rental-buffer-days-after">Hold After the Event</T>}
          hint={<T id="settings.default-settings.rental-buffer-days-after-hint">Days a rental is held after its event.</T>} /></SettingsFieldBox>
      </div></SettingsFields>
    </SettingsForm>
  </Section>;
}

function TimeTrackingCard() {
  const form = useDefaultsCard("time-tracking");
  return <Section title={<T id="settings.defaults.time-tracking">Time Tracking</T>} icon={defaultsCardIcons["time-tracking"]} collapsible>
    <SettingsForm name="Time Tracking" rowKey="defaults-time-tracking" save={form.save} dirty={form.dirty} onSubmit={(event) => form.submit(event, "Time defaults saved.")}>
      <SettingsFields cardKey="time-tracking"><div className="settings-grid settings-grid--short">
        <SettingsFieldBox id="idle-cutoff"><UnitField {...number(form, "idleCutoffMinutes")} min={1} max={60} unit={minutes}
          label={<T id="settings.default-settings.idle-cutoff">Idle Cutoff</T>}
          hint={<T id="settings.default-settings.idle-cutoff-hint">Time stops after this long without typing or clicking.</T>} /></SettingsFieldBox>
        <SettingsFieldBox id="time-interval"><FormField label={<T id="settings.default-settings.time-interval">Time Suggestions Every</T>}
          hint={<T id="settings.default-settings.time-interval-hint">Time boxes suggest times this far apart. Any other time can still be typed.</T>}>
          <Dropdown aria-label="Time Suggestions Every" value={String(form.draft.timeIntervalMinutes)}
            onChange={(event) => form.set("timeIntervalMinutes", Number(event.target.value))}>
            {timeIntervalChoices.map((choice) => <option key={choice} value={String(choice)}>{choice} min</option>)}
          </Dropdown>
        </FormField></SettingsFieldBox>
      </div></SettingsFields>
    </SettingsForm>
  </Section>;
}

function RemindersCard() {
  const form = useDefaultsCard("reminders");
  return <Section title={<T id="settings.defaults.reminders">Reminders and Alerts</T>} icon={defaultsCardIcons.reminders} collapsible>
    <SettingsForm name="Reminders and Alerts" rowKey="defaults-reminders" save={form.save} dirty={form.dirty} onSubmit={(event) => form.submit(event, "Reminders and alerts saved.")}>
      <SettingsFields cardKey="reminders"><div className="settings-grid settings-grid--short">
        <SettingsFieldBox id="addendum-reminder"><UnitField {...number(form, "addendumReminderDays")} min={1} max={30} unit={days}
          label={<T id="settings.default-settings.addendum-reminder-days">Addendum Reminder</T>}
          hint={<T id="settings.default-settings.addendum-reminder-days-hint">Remind the salesperson when an addendum remains unsigned.</T>} /></SettingsFieldBox>
        <SettingsFieldBox id="payment-reminder"><UnitField {...number(form, "paymentReminderDays")} max={30} unit={days}
          label={<T id="settings.default-settings.payment-reminder-days">Payment Reminder</T>}
          hint={<T id="settings.default-settings.payment-reminder-days-hint">Days before a payment is due that the assigned salesperson is reminded.</T>} /></SettingsFieldBox>
        <SettingsFieldBox id="production-escalation"><UnitField {...number(form, "productionEscalationHours")} min={1} max={720} unit={hours}
          label={<T id="settings.default-settings.production-escalation-hours">Production Escalation</T>}
          hint={<T id="settings.default-settings.production-escalation-hours-hint">Hours before an unaddressed production alert reaches the Sales Manager.</T>} /></SettingsFieldBox>
        <SettingsFieldBox id="balance-warning"><UnitField {...number(form, "balanceWarningDays")} max={30} unit={days}
          label={<T id="settings.default-settings.balance-warning-days">Payment Warning</T>}
          hint={<T id="settings.default-settings.balance-warning-days-hint">Days before an event that an unpaid scheduled balance raises a production alert.</T>} /></SettingsFieldBox>
      </div></SettingsFields>
    </SettingsForm>
  </Section>;
}

function ReadinessCard() {
  const form = useDefaultsCard("readiness");
  const start = form.draft.readinessStartDays;
  return <Section title={<T id="settings.default-settings.readiness-checks-start-days-before">Readiness Checks</T>} icon={defaultsCardIcons.readiness} collapsible
    hint={<T id="settings.default-settings.readiness-hint">Days before the event that each kind of readiness check starts showing.</T>}>
    <SettingsForm name="Readiness Checks" rowKey="defaults-readiness" save={form.save} dirty={form.dirty} onSubmit={(event) => form.submit(event, "Readiness checks saved.")}>
      <SettingsFields cardKey="readiness"><SettingsFieldBox id="readiness"><div className="settings-grid settings-grid--short">
        {(Object.keys(start) as ReadinessKind[]).map((kind) =>
          <UnitField key={kind} label={<ReadinessKindChip kind={kind} />} max={30} unit={days} value={String(start[kind])}
            onChange={(value) => form.set("readinessStartDays", { ...start, [kind]: Number(value) })} />)}
      </div></SettingsFieldBox></SettingsFields>
    </SettingsForm>
  </Section>;
}

function BeoCard() {
  const form = useDefaultsCard("beo");
  return <Section title={<T id="settings.defaults.beo">BEO</T>} icon={defaultsCardIcons.beo} collapsible>
    <SettingsForm name="BEO" rowKey="defaults-beo" save={form.save} dirty={form.dirty} onSubmit={(event) => form.submit(event, "BEO defaults saved.")}>
      <SettingsFields cardKey="beo"><SettingsFieldBox id="cleanup-template"><FormField label={<T id="settings.default-settings.beo-cleanup-checklist-template">Cleanup Checklist Template</T>}
        hint={<T id="settings.default-settings.one-section-per-line-items">One section per line, items separated by semicolons (Kitchen: wipe counters; empty fridge). Copied into each new BEO.</T>}>
        <textarea rows={5} value={form.draft.cleanupTemplate} onChange={(event) => form.set("cleanupTemplate", event.target.value)} />
      </FormField></SettingsFieldBox></SettingsFields>
    </SettingsForm>
  </Section>;
}

function PaymentTermsCard() {
  const form = useDefaultsCard("payment-terms");
  return <Section title={<T id="settings.defaults.payment-terms">Payment Terms</T>} icon={defaultsCardIcons["payment-terms"]} collapsible>
    <SettingsForm name="Payment Terms" rowKey="defaults-payment-terms" save={form.save} dirty={form.dirty} onSubmit={(event) => form.submit(event, "Payment terms saved.")}>
      <SettingsFields cardKey="payment-terms"><SettingsFieldBox id="payment-terms"><FormField label={<T id="settings.default-settings.default-payment-terms">Default Payment Terms</T>}
        hint={<T id="settings.default-settings.default-payment-terms-hint">The business's standard payment terms, kept as the default wording.</T>}>
        <textarea rows={5} maxLength={2000} value={form.draft.paymentTerms} onChange={(event) => form.set("paymentTerms", event.target.value)} />
      </FormField></SettingsFieldBox></SettingsFields>
    </SettingsForm>
  </Section>;
}
