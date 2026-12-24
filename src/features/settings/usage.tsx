import { useEffect, useState, type FormEvent } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { z } from "zod";
import { useResource } from "../../app/useResource";
import { Button, FormField, Section } from "../../components/shared";
import { request } from "../../services/core";
import { settingsApi, useBusinessSettings } from "../../services/settings";
import { usePermissions } from "../../app/permissions";
import { LabelT, T } from "../../app/copy";
import { SaveMessages, useSaveState } from "./tabs/common";
import { limitFields, limitText, limitValue, type LimitKey } from "./usage-limits";

const rowSchema = z.object({ metric: z.string(), label: z.string(), value: z.number(),
  limit: z.number(), period: z.string(), percent: z.number().nullable(),
  source: z.enum(["cloudflare", "estimate"]).optional() });
const format = (metric: string, value: number) =>
  metric.endsWith("bytes") ? `${(value / 1024 ** 2).toFixed(1)} MB` : value.toLocaleString();
type Draft = Record<LimitKey, string>;
const draftOf = (limits: Record<LimitKey, number>): Draft =>
  Object.fromEntries(limitFields.map((field) => [field.key, limitText(field, limits[field.key])])) as Draft;

// Company settings › Connections › Usage (the /settings/usage page before):
// current usage against the free-tier limits, and the limits, storage in GB.
export function UsagePage() {
  const manage = usePermissions().can("settings.manage");
  const settings = useBusinessSettings();
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState(() => draftOf(settings.defaults.freeTierLimits));
  useEffect(() => setDraft(draftOf(settings.defaults.freeTierLimits)), [settings.defaults]);
  const save = useSaveState();
  const usage = useResource(["free-tier-usage", revision], () =>
    request(rowSchema.array(), "/api/admin/usage"));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const limits: Partial<Record<LimitKey, number>> = {};
    for (const field of limitFields) {
      const value = limitValue(field, draft[field.key]);
      if (value === null) return save.fail(`Enter a number above 0 for ${field.label}.`);
      limits[field.key] = value;
    }
    // Onto the latest saved defaults, so another card's save meanwhile stays.
    const saved = await save.run(async () => {
      const latest = (await settingsApi.load()).defaults;
      await settingsApi.saveDefaults({ ...latest, freeTierLimits: limits as Record<LimitKey, number> });
    }, "Limits saved.");
    if (saved) setRevision((value) => value + 1);
  };
  return <PageGrid pageKey="settings.usage">
    <Block id="current-usage" name="Current usage" h={10}>
    <Section title={<T id="usage.usage-page.current-usage">Current Usage</T>}>
      {usage.error && <p role="alert"><T id="usage.usage-page.unable-to-load-usage">Unable to load usage.</T></p>}
      <ul>{usage.data?.map((row) => <li key={row.metric}>
        <strong>{row.label}</strong>: {format(row.metric, row.value)} / {format(row.metric, row.limit)}
        {row.percent !== null && ` (${row.percent}%)`} · {row.period}
        {row.source === "cloudflare" && <> · <T id="usage.usage-page.source-cloudflare">from Cloudflare</T></>}
        {row.source === "estimate" && <> · <T id="usage.usage-page.source-estimate">estimate</T></>}
      </li>)}</ul>
      <p className="settings-hint"><T id="usage.usage-page.usage-sources">Worker requests and database queries come from Cloudflare, read hourly, once its Analytics token is set up. Until then they are estimated by the Worker and can run low. Supabase Storage is the size of the files bucket and Supabase database the size of the database, each against what the Supabase Pro plan includes; GitHub minutes are reported by the ops workflow.</T></p>
    </Section>
    </Block>
    {manage && <Block id="limits" name="Free-tier limits" h={12}><Section title={<T id="usage.usage-page.free-tier-limits">Free-Tier Limits</T>}>
      <form className="settings-form usage-limits" noValidate onSubmit={(event) => void submit(event)}>
        <SaveMessages error={save.error} notice={save.notice} />
        {limitFields.map((field) => <FormField key={field.key}
          label={<LabelT id="usage.usage-page.limit" value={field.key}>{field.label}</LabelT>}>
          <span className="usage-limit">
            <input type="number" min="0" step={field.gb ? "any" : "1"} inputMode={field.gb ? "decimal" : "numeric"}
              value={draft[field.key]} onChange={(event) => setDraft((current) => ({ ...current, [field.key]: event.target.value }))} />
            <LabelT id="usage.usage-page.limit-unit" value={field.key}>{field.unit}</LabelT>
          </span>
        </FormField>)}
        <div className="form-actions">
          <Button shortcut="save" type="submit" disabled={save.busy}><T id="usage.usage-page.save-limits">Save Limits</T></Button>
        </div>
      </form>
      <p className="settings-hint"><T id="usage.usage-page.sms-uses-the-monthly-cap">SMS uses the monthly cap in Company settings → Company → SMS.</T></p>
    </Section></Block>}
  </PageGrid>;
}
