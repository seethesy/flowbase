import { z } from "zod";
import {
  conversationDetailSchema,
  conversationListSchema,
  messagePageSchema,
  messagePeopleSchema,
  messageReadersSchema,
  messageSchema,
  quickPickListSchema,
  type EditMessageInput,
  type NewGroupInput,
  type SendMessageInput,
} from "../../shared/messages";
import { request } from "./core";

// Messages: conversations, their messages and who is in them.
const base = "/api/messages";
const ok = z.object({ ok: z.literal(true) });
const path = (...parts: string[]) => [base, ...parts.map(encodeURIComponent)].join("/");
export const messagesApi = {
  list: () => request(conversationListSchema, base),
  people: () => request(messagePeopleSchema, `${base}/people`),
  quickPicks: () => request(quickPickListSchema, `${base}/quick-picks`),
  openDirect: (userId: string) => request(conversationDetailSchema, `${base}/direct`, "POST", { userId }),
  createGroup: (input: NewGroupInput) => request(conversationDetailSchema, `${base}/groups`, "POST", input),
  get: (id: string) => request(conversationDetailSchema, path(id)),
  markRead: (id: string) => request(ok, path(id, "read"), "POST", {}),
  addMembers: (id: string, userIds: string[]) => request(conversationDetailSchema, path(id, "members"), "POST", { userIds }),
  removeMember: (id: string, userId: string) => request(ok, path(id, "members", userId), "DELETE"),
  messages: (id: string, before?: string) =>
    request(messagePageSchema, before ? `${path(id, "messages")}?before=${encodeURIComponent(before)}` : path(id, "messages")),
  send: (id: string, input: SendMessageInput) => request(messageSchema, path(id, "messages"), "POST", input),
  edit: (id: string, messageId: string, input: EditMessageInput) => request(messageSchema, path(id, "messages", messageId), "PATCH", input),
  delete: (id: string, messageId: string) => request(messageSchema, path(id, "messages", messageId), "DELETE"),
  pin: (id: string, messageId: string, pinned: boolean) => request(messageSchema, path(id, "messages", messageId, "pin"), "POST", { pinned }),
  readers: (id: string, messageId: string) => request(messageReadersSchema, path(id, "messages", messageId, "readers")),
};
