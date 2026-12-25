import type { DashboardLayout } from "../../../../shared/dashboard-layout";
import type { GuideStep } from "../../../../shared/help-guides";
import { list, madeUpId, type Samples } from "../stand-in-db";

export default {
  statements: [
    // The Messages list.
    { has: "with mine as (", row: (index) => ({
      id: madeUpId(index), kind: index ? "group" : "announcement", name: `Chat ${index}`, left: false, last_at: "2026-06-01T12:00:00.000Z", last_body: "Hello", last_deleted: false,
      last_sender_id: madeUpId(index), last_sender_name: `Person ${index}`, unread: 1, member_count: 3, other_id: null, other_name: null, other_role: null, order_at: "2026-06-01T12:00:00.000Z",
    }) },
  ],
  values: {
    "help_guides.steps": (_, rows): GuideStep[] => list(rows, (n) => ({ title: `Step ${n}`, content: { type: "doc", content: [] }, screenshotId: madeUpId(n), target: null })),
    "dashboard_layouts.layout": (): DashboardLayout => ({ columns: [[]], hidden: [] }),
  },
  routes: {
    "/api/messages/:id/messages/:messageId/readers": { values: { "conversations.kind": () => "announcement" } },
    "/api/home/dashboard/:part": { params: { part: "tasks" } },
  },
} satisfies Samples;
