import { RoundCheck } from "../../../components/ui/round-check";
import { Section } from "../../../components/shared";
import { usePermissions } from "../../../app/permissions";
import { T, useCopy } from "../../../app/copy";
import { notificationCatalog, notificationSections, offeredNotificationTypes } from "../../../../shared/notifications";
import { notificationSectionTitles } from "../../home/notification-settings";
import { SettingsForm, UnitField } from "../settings-form";
import { SettingsFieldBox, SettingsFields } from "../settings-fields";
import { useDefaultsCard } from "../use-defaults-card";

// Company settings › Company › Text Messages: which notifications also go out as
// texts, in the groups Settings › My Notifications has them in. How many may go
// out is TextLimitCard, below.
export function TextTypesCard() {
  const { draft, set, save, submit, dirty } = useDefaultsCard("sms");
  // The Developer notifications show only to a Software Engineer; for anyone
  // else their setting stays as it was saved.
  const maintains = usePermissions().can("developer.read");
  const label = useCopy("settings.default-settings.urgent-notification-types-sms", "Urgent Notification Types");
  const chosen = draft.urgentNotificationTypes;
  return (
    <Section title={<T id="settings.sms-settings.sms-settings">Urgent Notifications By Text</T>} collapsible
      hint={<T id="settings.default-settings.recorded-in-the-sms-outbox">Recorded in the SMS Outbox for staff who opted in. No text is sent by the stub provider.</T>}>
      <SettingsForm name="Urgent Notifications By Text" rowKey="sms-settings" save={save} dirty={dirty} onSubmit={(event) => submit(event, "Text message settings saved.")}
        saveLabel={<T id="settings.sms-settings.save">Save</T>}>
        <SettingsFields cardKey="sms-settings"><SettingsFieldBox id="urgent-types"><div role="group" aria-label={label} className="settings-check-groups">
          {notificationSections.filter((section) => section !== "developer" || maintains).map((section) => <fieldset key={section} className="settings-checks">
            <legend className="field-label">{notificationSectionTitles[section]}</legend>
            {offeredNotificationTypes.filter((type) => notificationCatalog[type].section === section).map((type) => (
              <label key={type}>
                <RoundCheck checked={chosen.includes(type)}
                  onChange={(event) => set("urgentNotificationTypes", event.target.checked ? [...chosen, type] : chosen.filter((each) => each !== type))} />
                {notificationCatalog[type].label}
              </label>
            ))}
          </fieldset>)}
        </div></SettingsFieldBox></SettingsFields>
      </SettingsForm>
    </Section>
  );
}

// Developer › Connections › SMS Outbox: how many texts may go out in a calendar
// month. Urgent notifications past it go by email.
export function TextLimitCard() {
  const { draft, set, save, submit, dirty } = useDefaultsCard("text-limit");
  return (
    <Section title={<T id="settings.text-limit.title">Monthly Text Limit</T>} collapsible>
      <SettingsForm name="Monthly Text Limit" rowKey="text-limit" save={save} dirty={dirty} onSubmit={(event) => submit(event, "Monthly text limit saved.")}>
        <SettingsFields cardKey="text-limit"><SettingsFieldBox id="text-limit"><UnitField value={draft.monthlySmsCap} onChange={(value) => set("monthlySmsCap", value)}
          label={<T id="settings.text-limit.texts">Texts Per Calendar Month</T>} unit={<T id="settings.text-limit.unit">texts</T>}
          hint={<T id="settings.text-limit.hint">Urgent notifications past the limit go by email. 0 sends no texts.</T>} /></SettingsFieldBox></SettingsFields>
      </SettingsForm>
    </Section>
  );
}
