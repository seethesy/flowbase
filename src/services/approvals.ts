import { approvalRequestSchema } from "../../shared/approvals";
import { request, requestPage } from "./core";

export const approvalsApi = {
  list: (cursor?: string) => requestPage(approvalRequestSchema, `/api/approvals?queue=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`),
  // `edits` approves the approver's own values for requested fields.
  approve: (id: string, comment = "", edits?: Record<string, unknown>) =>
    request(approvalRequestSchema, `/api/approvals/${id}/approve`, "POST", { comment, ...(edits && { edits }) }),
  reject: (id: string, comment: string) => request(approvalRequestSchema, `/api/approvals/${id}/reject`, "POST", { comment }),
  withdraw: (id: string) => request(approvalRequestSchema, `/api/approvals/${id}/withdraw`, "POST", {}),
};
