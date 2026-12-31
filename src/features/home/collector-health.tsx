import { Activity, MessageSquare } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { formatPhone } from "../../../shared/phone";
import { formatBusinessDateTime } from "../../../shared/time";
import { useState } from "react";
import { z } from "zod";
import { useResource } from "../../app/useResource";
import { Button, Section, EmptyState } from "../../components/shared";
import { request } from "../../services/core";
import { usePermissions } from "../../app/permissions";
import { Plural, T } from "../../app/copy";

const runSchema = z.object({ at: z.string(), leadsFound: z.number(), status: z.string() });
const healthSchema = z.object({ site: z.string(), lastSuccessfulAt: z.string().nullable(),
  lastRunAt: z.string().nullable(), leadsFound: z.number().nullable(), status: z.string(),
  lastError: z.string().nullable(), noLeadsGapHours: z.number(), failureThreshold: z.number(),
  recentRuns: runSchema.array() });
const smsSchema = z.object({ id: z.string(), mobile: z.string(), body: z.string(),
  status: z.string(), provider: z.string(), createdAt: z.string() });
const instructions = "https://github.com/seethesy/Flowbase/blob/main/collector/README.md#ops-repo-setup";

// Developer › Connections › Collector (the /settings/collector page
// before): each lead site's recent runs and alert thresholds. Software
// Engineer only, as the Connections tab is.
export function CollectorHealthPage() {
  const manage = usePermissions().can("settings.manage");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const health = useResource(["collector-health", revision], () =>
    request(healthSchema.array(), "/api/admin/collector-health"));
  const save = async (site: string, form: HTMLFormElement) => {
    const fields = new FormData(form);
    try {
      await request(z.object({ saved: z.boolean() }), `/api/admin/collector-health/${site}`, "PUT", {
        noLeadsGapHours: Number(fields.get("gap")), failureThreshold: Number(fields.get("failures")) });
      setError(""); setRevision((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save."); }
  };
  const unmonitored = (["bark", "perfect_venue", "weddingpro", "eventective"] as const)
    .filter((site) => health.data && !health.data.some((row) => row.site === site));
  return <PageGrid pageKey="settings.collector">
    <Block id="monitoring" name="Collector Monitoring" h={5}>
    <p><a href={instructions} target="_blank" rel="noreferrer"><T id="collector-health.collector-health-page.collector-re-login-and-ops">Collector Re-Login and Ops Instructions</T></a></p>
    {manage && unmonitored.length > 0 && <div className="settings-inline"><T id="collector-health.collector-health-page.monitor-a-site-before-its">{"Monitor a site before its first run: "}</T>
      {unmonitored.map((site) => <Button key={site} type="button" variant="outline" onClick={() => {
        void request(z.object({ saved: z.boolean() }), `/api/admin/collector-health/${site}`, "PUT",
          { noLeadsGapHours: 48, failureThreshold: 3 }).then(() => setRevision((v) => v + 1))
          .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Unable to save."));
      }}>{site}</Button>)}</div>}
    </Block>
    <Block id="sites" name="Collector Sites" h={16}>
    {error && <p role="alert">{error}</p>}
    {health.error && <p role="alert"><T id="collector-health.collector-health-page.unable-to-load-collector-health">Unable to load collector health.</T></p>}
    {health.data?.length === 0 && <Section title={<T id="collector-health.collector-health-page.sites">Collector Sites</T>}>
      <EmptyState compact icon={Activity} title={<T id="collector-health.collector-health-page.no-runs">No collector runs yet.</T>} />
    </Section>}
    {health.data?.map((site) => <Section key={site.site} title={site.site}>
      <p><T id="collector-health.collector-health-page.status">{"Status: "}</T><strong>{site.status.replaceAll("_", " ")}</strong><T id="collector-health.collector-health-page.last-successful-run">{" · Last successful run: "}</T>{site.lastSuccessfulAt ?? <T id="collector-health.collector-health-page.never">Never</T>}<T id="collector-health.collector-health-page.latest-leads" values={{ value: site.leadsFound ?? "—" }}>{" · Latest leads: {value}"}</T></p>
      {site.lastError && <p><T id="collector-health.collector-health-page.last-error" values={{ lastError: site.lastError }}>{"Last error: {lastError}"}</T></p>}
      {manage && <form className="settings-inline" key={`${site.site}-${revision}`} onSubmit={(event) => { event.preventDefault(); void save(site.site, event.currentTarget); }}>
        <label><T id="collector-health.collector-health-page.no-leads-gap-hours">{"No-Leads Gap (Hours) "}</T><input name="gap" type="number" min="1" max="720" defaultValue={site.noLeadsGapHours} /></label>{" "}
        <label><T id="collector-health.collector-health-page.failures-before-alert">{"Failures Before Alert "}</T><input name="failures" type="number" min="1" max="20" defaultValue={site.failureThreshold} /></label>{" "}
        <Button shortcut="save" type="submit"><T id="collector-health.collector-health-page.save">Save</T></Button>
      </form>}
      <ul>{site.recentRuns.map((run) => <li key={run.at}><Plural id="collector-health.collector-health-page.leads" count={run.leadsFound} values={{ at: run.at, status: run.status, leadsFound: run.leadsFound }} one="{at}: {status}, {leadsFound} lead" other="{at}: {status}, {leadsFound} leads" /></li>)}</ul>
    </Section>)}
    </Block>
  </PageGrid>;
}

// Developer › Connections › SMS outbox (a card of the collector page
// before): the stub provider's recorded texts.
export function SmsOutboxPage() {
  const sms = useResource(["sms-outbox"], () => request(smsSchema.array(), "/api/admin/sms-outbox"));
  return <PageGrid pageKey="settings.sms-outbox">
    <Block id="sms" name="SMS Outbox" h={10}><Section title={<T id="collector-health.collector-health-page.sms-outbox">SMS Outbox</T>}>
      <p className="settings-hint"><T id="collector-health.collector-health-page.stub-messages-are-recorded-here">Stub messages are recorded here; no text is sent.</T></p>
      {sms.error && <p role="alert"><T id="collector-health.collector-health-page.unable-to-load-sms-outbox">Unable to load SMS Outbox.</T></p>}
      {sms.data?.length === 0 && <EmptyState compact icon={MessageSquare} title={<T id="collector-health.collector-health-page.no-messages">No messages yet.</T>} />}
      <ul>{sms.data?.map((message) => <li key={message.id}>{formatBusinessDateTime(message.createdAt)} · {formatPhone(message.mobile)} · {message.status} · {message.body}</li>)}</ul>
    </Section></Block>
  </PageGrid>;
}
