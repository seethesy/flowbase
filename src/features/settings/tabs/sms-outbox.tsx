import { MessageSquare } from "lucide-react";
import { z } from "zod";
import { formatPhone } from "../../../../shared/phone";
import { formatBusinessDateTime } from "../../../../shared/time";
import { T } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import type { CodeColumns } from "../../../app/live-edit/layout-state";
import { useResource } from "../../../app/useResource";
import { EmptyState, Section } from "../../../components/shared";
import { request } from "../../../services/core";
import { TextLimitCard } from "./text-messages";

const smsSchema = z.object({ id: z.string(), mobile: z.string(), body: z.string(),
  status: z.string(), provider: z.string(), createdAt: z.string() });
const columns: CodeColumns = { columns: [["sms"], ["text-limit"]], weights: [2, 1] };

// Developer › Connections › SMS Outbox: the stub provider's recorded texts, and
// how many may go out in a month.
export function SmsOutboxPage() {
  const sms = useResource(["sms-outbox"], () => request(smsSchema.array(), "/api/admin/sms-outbox"));
  return <PageGrid pageKey="settings.sms-outbox" columns={columns}>
    <Block id="sms" name="SMS Outbox" h={10}><Section title={<T id="collector-health.collector-health-page.sms-outbox">SMS Outbox</T>}>
      <p className="settings-hint"><T id="collector-health.collector-health-page.stub-messages-are-recorded-here">Stub messages are recorded here; no text is sent.</T></p>
      {sms.error && <p role="alert"><T id="collector-health.collector-health-page.unable-to-load-sms-outbox">Unable to load SMS Outbox.</T></p>}
      {sms.data?.length === 0 && <EmptyState compact icon={MessageSquare} title={<T id="collector-health.collector-health-page.no-messages">No messages yet.</T>} />}
      <ul>{sms.data?.map((message) => <li key={message.id}>{formatBusinessDateTime(message.createdAt)} · {formatPhone(message.mobile)} · {message.status} · {message.body}</li>)}</ul>
    </Section></Block>
    <Block id="text-limit" name="Monthly Text Limit" h={6}><TextLimitCard /></Block>
  </PageGrid>;
}
