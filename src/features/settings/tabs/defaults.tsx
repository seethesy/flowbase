import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Dropdown } from "../../../components/ui/Dropdown";
import { PeoplePicker } from "../../../components/ui/people-picker";
import { RoundCheck } from "../../../components/ui/round-check";
import { Button, FormField, Section, UnsavedLeaveGuard } from "../../../components/shared";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { LabelT, T, useCopy } from "../../../app/copy";
import { businessDefaultsSchema, timeIntervalChoices, type BusinessDefaults } from "../../../../shared/settings";
import { ratioBasisLabels, ratioBasisSchema } from "../../../../shared/inventory";
import { readinessKindLabels } from "../../../../shared/recent-changes";
import { notificationCatalog, offeredNotificationTypes } from "../../../../shared/notifications";
import { settingsApi, useBusinessSettings } from "../../../services/settings";
import { staffApi } from "../../../services/staff";
import { cardFields, cardChanged, draftOf, mergeCard, valuesOf, type DefaultsCard, type DefaultsDraft, type NumberKey } from "../defaults-draft";
import { SaveMessages, useSaveState } from "./common";
import { SettingsFieldBox, SettingsFields } from "../settings-fields";
import { LayoutRow } from "../../../app/live-edit/layout-row";

// The business defaults as four cards: Defaults and SMS Settings, each its own
// sub-tab of Company, Per-Guest Ratio Defaults on Setup › Inventory, and the
// Monthly Text Limit on Developer › Connections. Each keeps its
// own draft and saves only its own fields onto the latest saved defaults
// (defaults-draft.ts), so saving one never saves, wipes or overwrites another's.

const messageOf = (issue: { code: string; path: PropertyKey[]; message: string }) =>
  issue.code === "invalid_type" || issue.code === "too_small" || issue.code === "too_big"
    ? `Check ${String(issue.path[0] ?? "the values")
        .replace(/([A-Z])/g, " $1")
        .toLowerCase()}: ${issue.message}`
    : issue.message;

const own = (card: DefaultsCard, draft: DefaultsDraft, defaults: BusinessDefaults) =>
  JSON.stringify(cardFields(card, defaults).map((key) => draft[key]));

// A card's draft of the defaults. It follows what is saved while the card has
// no unsaved edits of its own; its edits stay through other cards' saves.
function useCardDraft(card: DefaultsCard) {
  const settings = useBusinessSettings();
  const [draft, setDraft] = useState(() => draftOf(settings.defaults));
  const shown = useRef(settings.defaults);
  useEffect(() => {
    const before = shown.current;
    shown.current = settings.defaults;
    if (!cardChanged(card, before, settings.defaults)) return;
    setDraft((current) =>
      own(card, current, before) === own(card, draftOf(before), before) ? draftOf(settings.defaults) : current,
    );
  }, [card, settings.defaults]);
  const save = useSaveState();
  const set = <K extends keyof DefaultsDraft>(key: K, value: DefaultsDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent, notice: string) => {
    event.preventDefault();
    void save.run(async () => {
      // The latest saved defaults, so a value another card or tab saved stays.
      const latest = (await settingsApi.load()).defaults;
      const parsed = businessDefaultsSchema.safeParse(mergeCard(latest, card, valuesOf(draft)));
      if (!parsed.success) throw new Error(messageOf(parsed.error.issues[0]));
      await settingsApi.saveDefaults(parsed.data);
    }, notice);
  };
  // The card's own fields differ from what is saved.
  const dirty = own(card, draft, settings.defaults) !== own(card, draftOf(settings.defaults), settings.defaults);
  return { settings, draft, set, save, submit, dirty };
}

function NumberField({ value, onChange, label, hint, min = 0 }: {
  value: string; onChange: (value: string) => void; label: ReactNode; hint: ReactNode; min?: number;
}) {
  return (
    <FormField label={label} hint={hint}>
      <input type="number" min={min} step={1} value={value} onChange={(e) => onChange(e.target.value)} />
    </FormField>
  );
}

export function DefaultsCard() {
  const specificManagersLabel = useCopy("settings.default-settings.specific-task-managers", "Specific Task Managers");
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true });
  const { draft, set, save, submit, dirty } = useCardDraft("defaults");
  const number = (key: NumberKey) => ({ value: draft[key], onChange: (value: string) => set(key, value) });
  return (
    <Section title={<T id="settings.default-settings.defaults">Defaults</T>} collapsible>
      <form className="settings-form" noValidate onSubmit={(e) => submit(e, "Defaults saved.")}>
        {dirty && <UnsavedLeaveGuard dirty />}
        <SaveMessages error={save.error} notice={save.notice} />
        <SettingsFields cardKey="defaults"><div className="form-grid">
          <SettingsFieldBox id="default-task-managers"><FormField label={<T id="settings.default-settings.default-task-managers">Default Task Managers</T>}
            hint={<T id="settings.default-settings.default-task-managers-hint">Who manages a new task when nobody else is chosen for it.</T>}>
            <Dropdown value={draft.defaultTaskManagers.mode} onChange={(e) => set("defaultTaskManagers", e.target.value === "all_admins" ? { mode: "all_admins", userIds: [] } : { mode: "people", userIds: [] })}>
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
          <SettingsFieldBox id="rental-buffer-before"><NumberField {...number("rentalBufferDaysBefore")}
            label={<T id="settings.default-settings.rental-buffer-days-before">Rental Buffer Days Before</T>}
            hint={<T id="settings.default-settings.rental-buffer-days-before-hint">Days a rental is held before its event.</T>} /></SettingsFieldBox>
          <SettingsFieldBox id="rental-buffer-after"><NumberField {...number("rentalBufferDaysAfter")}
            label={<T id="settings.default-settings.rental-buffer-days-after">Rental Buffer Days After</T>}
            hint={<T id="settings.default-settings.rental-buffer-days-after-hint">Days a rental is held after its event.</T>} /></SettingsFieldBox>
          <SettingsFieldBox id="hide-completed-tasks"><NumberField {...number("hideCompletedTasksAfterDays")}
            label={<T id="settings.default-settings.hide-completed-tasks">Hide Completed Tasks After N Days</T>}
            hint={<T id="settings.default-settings.hide-completed-tasks-hint">Completed tasks stay on the dashboard for this many days, from 0 to 90.</T>} /></SettingsFieldBox>
          <SettingsFieldBox id="idle-cutoff"><NumberField {...number("idleCutoffMinutes")} min={1}
            label={<T id="settings.default-settings.idle-cutoff">Time Tracking Idle Cutoff (Minutes)</T>}
            hint={<T id="settings.default-settings.idle-cutoff-hint">Time stops after this long without typing or clicking.</T>} /></SettingsFieldBox>
          <SettingsFieldBox id="time-interval"><FormField label={<T id="settings.default-settings.time-interval">Time Suggestions Every</T>}
            hint={<T id="settings.default-settings.time-interval-hint">Time boxes suggest times this far apart. Any other time can still be typed.</T>}>
            <Dropdown aria-label="Time Suggestions Every" value={String(draft.timeIntervalMinutes)}
              onChange={(e) => set("timeIntervalMinutes", Number(e.target.value))}>
              {timeIntervalChoices.map((minutes) => <option key={minutes} value={String(minutes)}>{minutes} min</option>)}
            </Dropdown>
          </FormField></SettingsFieldBox>
          <SettingsFieldBox id="addendum-reminder"><NumberField {...number("addendumReminderDays")} min={1}
            label={<T id="settings.default-settings.addendum-reminder-days">Addendum Reminder Days</T>}
            hint={<T id="settings.default-settings.addendum-reminder-days-hint">Remind the salesperson when an addendum remains unsigned.</T>} /></SettingsFieldBox>
          <SettingsFieldBox id="payment-reminder"><NumberField {...number("paymentReminderDays")}
            label={<T id="settings.default-settings.payment-reminder-days">Payment Reminder Days</T>}
            hint={<T id="settings.default-settings.payment-reminder-days-hint">Days before a payment is due that the assigned salesperson is reminded.</T>} /></SettingsFieldBox>
          <SettingsFieldBox id="production-escalation"><NumberField {...number("productionEscalationHours")} min={1}
            label={<T id="settings.default-settings.production-escalation-hours">Production Escalation Hours</T>}
            hint={<T id="settings.default-settings.production-escalation-hours-hint">Hours before an unaddressed production alert reaches the Sales Manager.</T>} /></SettingsFieldBox>
          <SettingsFieldBox id="balance-warning"><NumberField {...number("balanceWarningDays")}
            label={<T id="settings.default-settings.balance-warning-days">Balance Warning Days</T>}
            hint={<T id="settings.default-settings.balance-warning-days-hint">Days before an event that an unpaid scheduled balance raises a production alert.</T>} /></SettingsFieldBox>
        </div>
        <SettingsFieldBox id="readiness"><fieldset className="settings-urgent"><legend><T id="settings.default-settings.readiness-checks-start-days-before">Readiness Checks Start (Days Before Event)</T></legend>
          {(Object.keys(draft.readinessStartDays) as (keyof BusinessDefaults["readinessStartDays"])[]).map((kind) =>
            <FormField key={kind} label={<LabelT id="settings.default-settings.readiness-kind" value={kind}>{readinessKindLabels[kind]}</LabelT>}
              hint={<T id="settings.default-settings.readiness-hint">Days before the event that this kind of readiness check starts showing.</T>}>
              <input type="number" min="0" max="30" value={draft.readinessStartDays[kind]}
                onChange={(event) => set("readinessStartDays", { ...draft.readinessStartDays, [kind]: Number(event.target.value) })} />
            </FormField>)}
        </fieldset></SettingsFieldBox>
        <SettingsFieldBox id="payment-terms"><FormField label={<T id="settings.default-settings.default-payment-terms">Default Payment Terms</T>}
          hint={<T id="settings.default-settings.default-payment-terms-hint">The business's standard payment terms, kept as the default wording.</T>}>
          <textarea
            rows={3}
            maxLength={2000}
            value={draft.paymentTerms}
            onChange={(e) => set("paymentTerms", e.target.value)}
          />
        </FormField></SettingsFieldBox>
        <SettingsFieldBox id="cleanup-template"><FormField label={<T id="settings.default-settings.beo-cleanup-checklist-template">BEO Cleanup Checklist Template</T>} hint={<T id="settings.default-settings.one-section-per-line-items">One section per line, items separated by semicolons (Kitchen: wipe counters; empty fridge). Copied into each new BEO.</T>}>
          <textarea
            rows={5}
            value={draft.cleanupTemplate}
            onChange={(e) => set("cleanupTemplate", e.target.value)}
          />
        </FormField></SettingsFieldBox></SettingsFields>
        <div className="form-actions">
          <LayoutRow rowKey="defaults.actions"><Button shortcut="save" type="submit" disabled={save.busy}>
            <T id="settings.default-settings.save-defaults">Save Defaults</T>
          </Button></LayoutRow>
        </div>
      </form>
    </Section>
  );
}

// Company settings › Company › Text Messages: which notifications also go out as
// texts. How many may go out is TextLimitCard, below.
export function SmsSettingsCard() {
  const { draft, set, save, submit, dirty } = useCardDraft("sms");
  // The Developer notifications show only to a Software Engineer; for anyone
  // else their setting stays as it was saved.
  const maintains = usePermissions().can("developer.read");
  const types = offeredNotificationTypes.filter((type) => maintains || notificationCatalog[type].section !== "developer");
  return (
    <Section title={<T id="settings.sms-settings.sms-settings">SMS Settings</T>} collapsible>
      <form className="settings-form" noValidate onSubmit={(e) => submit(e, "SMS settings saved.")}>
        {dirty && <UnsavedLeaveGuard dirty />}
        <SaveMessages error={save.error} notice={save.notice} />
        <SettingsFields cardKey="sms-settings"><SettingsFieldBox id="urgent-types"><fieldset className="settings-urgent">
          <legend><T id="settings.default-settings.urgent-notification-types-sms">Urgent Notification Types (SMS)</T></legend>
          <p className="settings-hint"><T id="settings.default-settings.recorded-in-the-sms-outbox">Recorded in the SMS Outbox for staff who opted in. No text is sent by the stub provider.</T></p>
          {types.map((type) => (
            <label key={type}>
              <RoundCheck
                checked={draft.urgentNotificationTypes.includes(type)}
                onChange={(e) =>
                  set(
                    "urgentNotificationTypes",
                    e.target.checked
                      ? [...draft.urgentNotificationTypes, type]
                      : draft.urgentNotificationTypes.filter((t) => t !== type),
                  )
                }
              />
              {notificationCatalog[type].label}
            </label>
          ))}
        </fieldset></SettingsFieldBox></SettingsFields>
        <div className="form-actions">
          <LayoutRow rowKey="sms-settings.actions"><Button shortcut="save" type="submit" disabled={save.busy}>
            <T id="settings.sms-settings.save">Save SMS Settings</T>
          </Button></LayoutRow>
        </div>
      </form>
    </Section>
  );
}

// Developer › Connections › SMS Outbox: how many texts may go out in a calendar
// month. Urgent notifications past it go by email.
export function TextLimitCard() {
  const { draft, set, save, submit, dirty } = useCardDraft("text-limit");
  return (
    <Section title={<T id="settings.text-limit.title">Monthly Text Limit</T>} collapsible>
      <form className="settings-form" noValidate onSubmit={(e) => submit(e, "Monthly text limit saved.")}>
        {dirty && <UnsavedLeaveGuard dirty />}
        <SaveMessages error={save.error} notice={save.notice} />
        <SettingsFields cardKey="text-limit"><SettingsFieldBox id="text-limit"><NumberField value={draft.monthlySmsCap} onChange={(value) => set("monthlySmsCap", value)}
          label={<T id="settings.text-limit.texts">Texts Per Calendar Month</T>}
          hint={<T id="settings.text-limit.hint">Urgent notifications past the limit go by email. 0 sends no texts.</T>} /></SettingsFieldBox></SettingsFields>
        <div className="form-actions">
          <LayoutRow rowKey="text-limit.actions"><Button shortcut="save" type="submit" disabled={save.busy || !dirty}>
            <T id="settings.text-limit.save">Save</T>
          </Button></LayoutRow>
        </div>
      </form>
    </Section>
  );
}

// Setup › Inventory: the quantity a new inventory item in a category starts with.
export function RatioDefaultsCard() {
  const categoryPlaceholder = useCopy("settings.default-settings.category.placeholder", "Category");
  const quantityPlaceholder = useCopy("settings.default-settings.quantity.placeholder", "Quantity");
  const { settings, draft, set, save, submit } = useCardDraft("ratios");
  const setRatio = (index: number, field: "category" | "quantity" | "basis", value: string) =>
    set(
      "ratioDefaults",
      draft.ratioDefaults.map((row, i) => (i === index ? { ...row, [field]: value } : row)),
    );
  const categories = [
    ...new Set(
      (
        [
          "rental_category",
          "decor_category",
          "kitchen_equipment_category",
          "ingredient_category",
          "supply_category",
        ] as const
      ).flatMap((key) =>
        (settings.lists[key] ?? []).filter((v) => !v.archived).map((v) => v.label),
      ),
    ),
  ];
  return (
    <Section title={<T id="settings.ratio-defaults.per-guest-ratio-defaults">Per-Guest Ratio Defaults</T>} collapsible>
      <form className="settings-form" noValidate onSubmit={(e) => submit(e, "Ratio defaults saved.")}>
        <SaveMessages error={save.error} notice={save.notice} />
        <LayoutRow rowKey="ratio-defaults.hint"><p className="settings-hint"><T id="settings.default-settings.a-new-inventory-item-in">A new inventory item in the category starts with this ratio.</T></p></LayoutRow>
        <datalist id="ratio-categories">
          {categories.map((category) => (
            <option key={category} value={category} />
          ))}
        </datalist>
        <SettingsFields cardKey="ratio-defaults"><SettingsFieldBox id="ratio-rows">{draft.ratioDefaults.map((row, index) => (
          <div className="settings-inline" key={index}>
            <input
              aria-label={`Ratio ${index + 1} Category`}
              list="ratio-categories"
              placeholder={categoryPlaceholder} data-copy-id="settings.default-settings.category.placeholder"
              value={row.category}
              onChange={(e) => setRatio(index, "category", e.target.value)}
            />
            <input
              aria-label={`Ratio ${index + 1} Quantity`}
              type="number"
              min={0}
              step="any"
              placeholder={quantityPlaceholder} data-copy-id="settings.default-settings.quantity.placeholder"
              value={row.quantity}
              onChange={(e) => setRatio(index, "quantity", e.target.value)}
            />
            <Dropdown
              aria-label={`Ratio ${index + 1} Basis`}
              value={row.basis}
              onChange={(e) => setRatio(index, "basis", e.target.value)}
            >
              {ratioBasisSchema.options.map((basis) => (
                <option key={basis} value={basis}>
                  {ratioBasisLabels[basis]}
                </option>
              ))}
            </Dropdown>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                set(
                  "ratioDefaults",
                  draft.ratioDefaults.filter((_, i) => i !== index),
                )
              }
            >
              <T id="settings.default-settings.remove">Remove</T>
            </Button>
          </div>
        ))}</SettingsFieldBox></SettingsFields>
        <div className="form-actions">
          <LayoutRow rowKey="ratio-defaults.actions"><Button
            type="button"
            variant="outline"
            onClick={() =>
              set("ratioDefaults", [
                ...draft.ratioDefaults,
                { category: "", quantity: "", basis: "per_guest" },
              ])
            }
          >
            <T id="settings.default-settings.add-ratio-default">Add Ratio Default</T>
          </Button>
          <Button shortcut="save" type="submit" disabled={save.busy}>
            <T id="settings.ratio-defaults.save">Save Ratio Defaults</T>
          </Button>
          </LayoutRow>
        </div>
      </form>
    </Section>
  );
}
