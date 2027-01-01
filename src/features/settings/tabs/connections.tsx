import { Check } from "lucide-react";
import { systemStatusSchema } from "../../../../shared/system-health";
import { SystemStatusCard } from "./system-status";
import { useState, type ReactNode } from "react";
import { z } from "zod";
import { SubTabs } from "./sub-tabs";
import { CollectorHealthPage } from "../../home/collector-health";
import { SmsOutboxPage } from "./sms-outbox";
import { UsagePage } from "../usage";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import type { CodeColumns } from "../../../app/live-edit/layout-state";
import { useResource } from "../../../app/useResource";
import { T } from "../../../app/copy";
import { Button, ErrorText, LoadingSkeleton, Section, EmptyState } from "../../../components/shared";
import { request } from "../../../services/core";
import { connectionSecrets, type Connection, type ConnectionService } from "../../../../shared/connections";
import { formatBusinessDateTime } from "../../../../shared/time";

// Developer › Connections: one card per outside service with
// its status, its latest webhook or lead collector run, and how to set it up.
// Setup itself stays in Cloudflare and GitHub secrets: no connect buttons.
const JIRA = "https://sybertechlabs.atlassian.net/browse/";

type Service = { label: string; name: ReactNode; about: ReactNode; ticket: string; steps: ReactNode[]; activity: "webhook" | "run" | "none" };
const services: Record<ConnectionService, Service> = {
  docusign: {
    label: "DocuSign",
    name: <T id="settings.connections.docusign.name">DocuSign</T>,
    about: <T id="settings.connections.docusign.about">Sends proposals for signature; a signed envelope closes the proposal and saves the signed PDF.</T>,
    ticket: "FLOW-628",
    activity: "webhook",
    steps: [
      <T key="1" id="settings.connections.docusign.step-1">Create a DocuSign app in Apps and Keys and note its integration key, user id and API account id.</T>,
      <T key="2" id="settings.connections.docusign.step-2">Generate its RSA key pair and grant consent once.</T>,
      <T key="3" id="settings.connections.docusign.step-3">Add a Connect configuration for envelope events with HMAC on.</T>,
      <T key="4" id="settings.connections.docusign.step-4">Add the Worker secrets below.</T>,
    ],
  },
  square: {
    label: "Square",
    name: <T id="settings.connections.square.name">Square</T>,
    about: <T id="settings.connections.square.about">Card invoices and payments: card clients get a Square invoice, and paying it marks the invoice Paid.</T>,
    ticket: "FLOW-543",
    activity: "webhook",
    steps: [
      <T key="1" id="settings.connections.square.step-1">{"Create the {crmName} application in the Square developer dashboard."}</T>,
      <T key="2" id="settings.connections.square.step-2">Copy the access token and location id for each environment.</T>,
      <T key="3" id="settings.connections.square.step-3">Subscribe the invoice webhook and copy its signature key.</T>,
      <T key="4" id="settings.connections.square.step-4">Add the Worker secrets below.</T>,
    ],
  },
  eventbrite: {
    label: "Eventbrite",
    name: <T id="settings.connections.eventbrite.name">Eventbrite</T>,
    about: <T id="settings.connections.eventbrite.about">{"Ticketed events: Eventbrite events come in as {crmName} events with tickets sold as the guest count."}</T>,
    ticket: "FLOW-629",
    activity: "webhook",
    steps: [
      <T key="1" id="settings.connections.eventbrite.step-1">Create an API key in Eventbrite and copy its private token.</T>,
      <T key="2" id="settings.connections.eventbrite.step-2">Find your organization id.</T>,
      <T key="3" id="settings.connections.eventbrite.step-3">Add the webhook for event and order changes.</T>,
      <T key="4" id="settings.connections.eventbrite.step-4">Add the Worker secrets below.</T>,
    ],
  },
  bark: {
    label: "Bark",
    name: <T id="settings.connections.bark.name">Bark</T>,
    about: <T id="settings.connections.bark.about">New-lead emails from Bark become leads, read from the lead mailbox.</T>,
    ticket: "FLOW-116",
    activity: "run",
    steps: [
      <T key="1" id="settings.connections.bark.step-1">Send Bark's lead notifications to the lead mailbox.</T>,
      <T key="2" id="settings.connections.bark.step-2">Set up the lead mailbox (its card).</T>,
    ],
  },
  eventective: {
    label: "Eventective",
    name: <T id="settings.connections.eventective.name">Eventective</T>,
    about: <T id="settings.connections.eventective.about">Same as Bark: lead emails from Eventective become leads.</T>,
    ticket: "FLOW-116",
    activity: "run",
    steps: [
      <T key="1" id="settings.connections.eventective.step-1">Send Eventective's lead notifications to the lead mailbox.</T>,
      <T key="2" id="settings.connections.eventective.step-2">Set up the lead mailbox (its card).</T>,
    ],
  },
  zoominfo: {
    label: "ZoomInfo",
    name: <T id="settings.connections.zoominfo.name">ZoomInfo</T>,
    about: <T id="settings.connections.zoominfo.about">Fills company, size and industry on corporate leads from their email domain. Needs a ZoomInfo plan with API access.</T>,
    ticket: "FLOW-632",
    activity: "none",
    steps: [
      <T key="1" id="settings.connections.zoominfo.step-1">Confirm your ZoomInfo plan includes API access.</T>,
      <T key="2" id="settings.connections.zoominfo.step-2">Create API credentials (client id and private key) in the Admin Portal.</T>,
      <T key="3" id="settings.connections.zoominfo.step-3">Add the Worker secrets below.</T>,
    ],
  },
  "lead-mailbox": {
    label: "Gmail Lead Mailbox",
    name: <T id="settings.connections.lead-mailbox.name">Gmail Lead Mailbox</T>,
    about: <T id="settings.connections.lead-mailbox.about">The lead collector reads lead emails from the business mailbox, read-only, on a schedule.</T>,
    ticket: "FLOW-116",
    activity: "run",
    steps: [
      <T key="1" id="settings.connections.lead-mailbox.step-1">Authorize Gmail read-only with the collector's helper.</T>,
      <T key="2" id="settings.connections.lead-mailbox.step-2">Store the collector's Gmail secrets in the ops repository.</T>,
      <T key="3" id="settings.connections.lead-mailbox.step-3">Add the Worker secret below and turn on the collector's schedule.</T>,
    ],
  },
};
const order = Object.keys(services) as ConnectionService[];
const columns: CodeColumns = { columns: [["docusign", "bark", "lead-mailbox"], ["square", "eventective"], ["eventbrite", "zoominfo"]] };

// Connections in five sub-tabs, each its own page layout: the
// services (Integrations), System status (with failed ingest receipts; the
// Operations page before), Collector, SMS outbox and Usage (pages of their own
// before, which /settings/collector, /settings/usage and /settings/operations
// now open).
export function ConnectionsTab() {
  return <SubTabs copyKey="settings.connections" tabs={[
    { tab: "integrations", name: "Integrations", page: <IntegrationsPage /> },
    { tab: "status", name: "System Status", page: <SystemStatusPage /> },
    { tab: "collector", name: "Collector", page: <CollectorHealthPage /> },
    { tab: "sms", name: "SMS Outbox", page: <SmsOutboxPage /> },
    { tab: "usage", name: "Usage", page: <UsagePage /> },
  ]} />;
}

// The status request carries the service cards too.
const useSystemStatus = () => useResource(["settings-system-status"], () => request(systemStatusSchema, "/api/admin/system-status"));

function IntegrationsPage() {
  const connections = useSystemStatus();
  if (connections.error) return <ErrorText message={connections.error} />;
  if (!connections.data) return <LoadingSkeleton />;
  const byService = new Map(connections.data.connections.map((connection) => [connection.service, connection]));
  return <PageGrid pageKey="settings.connections" columns={columns}
    blockIds={["docusign", "square", "eventbrite", "bark", "eventective", "zoominfo", "lead-mailbox"]}>
    {order.map((service) => {
      const connection = byService.get(service);
      return connection && <Block key={service} id={service} name={services[service].label} h={10}><ConnectionCard connection={connection} /></Block>;
    })}
  </PageGrid>;
}

const receiptSchema = z.object({ id: z.string(), source: z.string().optional(), lastError: z.string().nullable().optional() });
function SystemStatusPage() {
  const status = useSystemStatus();
  const receipts = useResource(["operations-receipts"], () => request(receiptSchema.array(), "/api/admin/ingest-receipts?status=failed"));
  return <PageGrid pageKey="settings.operations">
    <Block id="system-status" name="System Status" h={22}><SystemStatusCard resource={status} /></Block>
    <Block id="receipts" name="Failed Ingest Receipts" h={10}>
      <Section title={<T id="operations.operations-page.failed-ingest-receipts">Failed Ingest Receipts</T>}>
        <ErrorText message={receipts.error} />
        {!receipts.data && !receipts.error && <LoadingSkeleton />}
        {receipts.data?.length === 0 && <EmptyState compact icon={Check} title={<T id="operations.operations-page.none">None.</T>} />}
        <ul>{receipts.data?.map((item) => <li key={item.id}>{item.id} · {item.source ?? <T id="operations.operations-page.ingest">ingest</T>}{item.lastError && ` · ${item.lastError}`}</li>)}</ul>
      </Section>
    </Block>
  </PageGrid>;
}

function ConnectionCard({ connection }: { connection: Connection }) {
  const service = services[connection.service];
  const [open, setOpen] = useState(false);
  return <Section title={service.name}>
    <div className="connection-card" data-connection={connection.service} data-status={connection.status}>
      <p className="settings-hint">{service.about}</p>
      <p className={`connection-status connection-status--${connection.status}`} role="status">
        <span className="connection-dot" aria-hidden="true" />
        {connection.status === "connected" ? <T id="settings.connections.status.connected">Connected</T>
          : connection.status === "problem" ? <T id="settings.connections.status.problem">Problem</T>
            : <T id="settings.connections.status.not-set-up">Not set up</T>}
      </p>
      {connection.status === "problem" && connection.missing.length > 0 &&
        <p className="connection-detail"><T id="settings.connections.missing" values={{ names: connection.missing.join(", ") }}>{"Missing Worker secrets: {names}"}</T></p>}
      <LastActivity connection={connection} kind={service.activity} />
      <Button variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <T id="settings.connections.hide-setup-steps">Hide Setup Steps</T> : <T id="settings.connections.show-setup-steps">Show Setup Steps</T>}
      </Button>
      {open && <div className="connection-setup">
        <ol>{service.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
        <p className="connection-detail"><T id="settings.connections.worker-secrets" values={{ names: connectionSecrets[connection.service].join(", ") }}>{"Worker secrets: {names}"}</T></p>
        <p><a href={`${JIRA}${service.ticket}`} target="_blank" rel="noreferrer">
          <T id="settings.connections.instructions" values={{ ticket: service.ticket }}>{"Setup Instructions ({ticket})"}</T>
        </a></p>
      </div>}
    </div>
  </Section>;
}

function LastActivity({ connection, kind }: { connection: Connection; kind: Service["activity"] }) {
  const last = connection.last;
  if (kind === "none") return null;
  if (!last)
    return <p className="connection-detail">{kind === "run"
      ? <T id="settings.connections.no-runs">No lead collector runs yet.</T>
      : <T id="settings.connections.no-webhooks">No webhooks received yet.</T>}</p>;
  const when = formatBusinessDateTime(last.at);
  return <p className="connection-detail">
    {kind === "run"
      ? <T id="settings.connections.last-run" values={{ when, result: last.result }}>{"Last run {when}: {result}"}</T>
      : <T id="settings.connections.last-webhook" values={{ when, result: last.result }}>{"Last webhook {when}: {result}"}</T>}
    {last.counts && <> · <T id="settings.connections.run-counts" values={{ read: last.counts.read, imported: last.counts.imported, unrecognized: last.counts.unrecognized }}>
      {"{read} read, {imported} imported, {unrecognized} unrecognized"}</T></>}
  </p>;
}
