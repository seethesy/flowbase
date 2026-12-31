import type { DashboardLayout } from "../../../../shared/dashboard-layout";
import type { GuideStep } from "../../../../shared/help-guides";
import { list, madeUpId, type Samples } from "../stand-in-db";

// An event's start and end in New York, which the database writes out.
const startTimes = { starts: () => "2026-06-01 18:00", ends: () => "2026-06-01 22:30" };

export default {
  statements: [
    // The Messages list.
    { has: "with mine as (", row: (index) => ({
      id: madeUpId(index), kind: index ? "group" : "announcement", name: `Chat ${index}`, left: false, last_at: "2026-06-01T12:00:00.000Z", last_body: "Hello", last_deleted: false,
      last_sender_id: madeUpId(index), last_sender_name: `Person ${index}`, unread: 1, member_count: 3, other_id: null, other_name: null, other_role: null, order_at: "2026-06-01T12:00:00.000Z",
    }) },
  ],
  values: {
    "canva_designs.preview": () => "data:image/png;base64,AAAA",
    "help_guides.steps": (_, rows): GuideStep[] => list(rows, (n) => ({ title: `Step ${n}`, content: { type: "doc", content: [] }, screenshotId: madeUpId(n), target: null })),
    "dashboard_layouts.layout": (): DashboardLayout => ({ columns: [[]], hidden: [] }),
  },
  routes: {
    "/api/help-guides": { queries: ["", "all=true"] },
    "/api/marketing/designs": { queries: ["", "tab=events", "all=true", `eventId=${madeUpId(0)}`] },
    "/api/marketing/events": { values: startTimes },
    "/api/marketing/events/past": { values: startTimes },
    "/api/marketing/orders": { queries: ["", "archived=true", `eventId=${madeUpId(0)}`] },
    "/api/messages/:id/messages/:messageId/readers": { values: { "conversations.kind": () => "announcement" } },
    "/api/home/dashboard/:part": { params: { part: "tasks" } },
  },
} satisfies Samples;
