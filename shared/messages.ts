import { z } from "zod";
import { id, localDate, text, timestamp } from "./schema-primitives";

// Messages: direct messages between two people, group chats and
// the one Announcements channel everyone is in. The Worker keeps the rules
// (worker/records/home/messages.ts); the page is src/features/home/messages.

export const conversationKinds = ["direct", "group", "announcement"] as const;
export const conversationKindSchema = z.enum(conversationKinds);
export type ConversationKind = z.infer<typeof conversationKindSchema>;

// A message's text, emoji included (they are plain text).
export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_GROUP_NAME = 80;
// Your own chat message can be edited or deleted for this long after sending.
// Admins edit and delete announcements at any time.
export const EDIT_WINDOW_MS = 15 * 60_000;
// Pinned announcements stay at the top of the channel.
export const MAX_PINNED = 3;
// One page of a conversation's messages.
export const MESSAGE_PAGE_SIZE = 50;
// A group made from people and quick picks.
export const MAX_GROUP_MEMBERS = 300;

export const withinEditWindow = (sentAt: Date | string, now = new Date()) =>
  now.getTime() - new Date(sentAt).getTime() <= EDIT_WINDOW_MS;

// Live delivery: each person listens on a private Realtime topic of
// their own, and the Worker pings only a conversation's members there. The ping
// names the conversation, never a message's text; the page then reads it
// through the API, which applies the member rules. The policy on
// realtime.messages lets a session join only its own topic (drizzle/0181).
export const MESSAGES_TOPIC_PREFIX = "flowbase-messages:";
export const MESSAGE_EVENT = "message";
export const messagesTopic = (userId: string) => `${MESSAGES_TOPIC_PREFIX}${userId}`;
export type MessagePing = { at: string; conversationId: string };

const body = z
  .string()
  .max(MAX_MESSAGE_LENGTH + 200)
  .transform((value) => value.replace(/\s+$/u, "").replace(/^\s*\n/u, ""))
  .pipe(
    z
      .string()
      .min(1, "Write a message first.")
      .max(MAX_MESSAGE_LENGTH, `Keep a message to ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters.`)
      .refine((value) => value.trim().length > 0, "Write a message first."),
  );

export const sendMessageInputSchema = z.object({
  body,
  // Announcements only.
  pinned: z.boolean().default(false),
});
export type SendMessageInput = z.input<typeof sendMessageInputSchema>;
export const editMessageInputSchema = z.object({ body });
export type EditMessageInput = z.input<typeof editMessageInputSchema>;
export const pinMessageInputSchema = z.object({ pinned: z.boolean() });

// Quick picks: whole roles, positions, or everyone scheduled on
// a day. The server turns them into people when the group is made; the group
// doesn't follow later role changes.
export const quickPickKinds = ["role", "position", "working"] as const;
export const quickPickRefSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("role"), key: text(60).min(1) }),
  z.object({ kind: z.literal("position"), key: text(120).min(1) }),
  z.object({ kind: z.literal("working"), key: localDate }),
]);
export type QuickPickRef = z.infer<typeof quickPickRefSchema>;
export const quickPickSchema = z.object({
  kind: z.enum(quickPickKinds),
  key: z.string(),
  label: z.string(),
  // How many active people it holds now.
  count: z.number().int().min(0),
});
export type QuickPick = z.infer<typeof quickPickSchema>;

export const directInputSchema = z.object({ userId: id });
export const newGroupInputSchema = z
  .object({
    name: text(MAX_GROUP_NAME).min(1, "Name the group."),
    userIds: z.array(id).max(MAX_GROUP_MEMBERS).default([]),
    picks: z.array(quickPickRefSchema).max(40).default([]),
  })
  .refine((value) => value.userIds.length > 0 || value.picks.length > 0, "Choose who is in the group.");
export type NewGroupInput = z.input<typeof newGroupInputSchema>;
export const addMembersInputSchema = z.object({ userIds: z.array(id).min(1).max(MAX_GROUP_MEMBERS) });

export const messagePersonSchema = z.object({ id, name: z.string(), role: z.string() });
export type MessagePerson = z.infer<typeof messagePersonSchema>;

export const lastMessageSchema = z.object({
  senderName: z.string(),
  mine: z.boolean(),
  // Empty when deleted.
  body: z.string(),
  deleted: z.boolean(),
  sentAt: timestamp,
});

export const conversationSummarySchema = z.object({
  id,
  kind: conversationKindSchema,
  // A group's name; "Announcements"; a direct chat's other person.
  name: z.string(),
  // A direct chat's other person.
  otherPerson: messagePersonSchema.nullable(),
  memberCount: z.number().int().min(0),
  lastMessage: lastMessageSchema.nullable(),
  unread: z.number().int().min(0),
  // Whether the viewer can post here: a current member, and for Announcements an Admin.
  canPost: z.boolean(),
  // The viewer left or was taken out: they still read what they saw.
  left: z.boolean(),
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const conversationListSchema = z.object({
  conversations: z.array(conversationSummarySchema),
  // The sidebar badge: unread messages across every conversation.
  unreadTotal: z.number().int().min(0),
});
export type ConversationList = z.infer<typeof conversationListSchema>;

export const conversationDetailSchema = conversationSummarySchema.extend({
  members: z.array(messagePersonSchema),
  createdBy: id.nullable(),
  // The creator or an Admin adds and removes a group's members.
  canManage: z.boolean(),
});
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;

export const readCountSchema = z.object({ read: z.number().int().min(0), of: z.number().int().min(0) });
export const messageSchema = z.object({
  id,
  conversationId: id,
  sender: messagePersonSchema,
  mine: z.boolean(),
  // Empty once deleted.
  body: z.string(),
  sentAt: timestamp,
  editedAt: timestamp.nullable(),
  deleted: z.boolean(),
  pinned: z.boolean(),
  // Whether the viewer may still edit or delete it.
  canChange: z.boolean(),
  // Announcements, for Admins: Read by N of M.
  readBy: readCountSchema.nullable(),
});
export type ChatMessage = z.infer<typeof messageSchema>;

export const messagePageSchema = z.object({
  // Oldest first, so the newest is at the bottom.
  messages: z.array(messageSchema),
  // Pinned announcements, newest pin first, shown above the rest.
  pinned: z.array(messageSchema),
  hasMore: z.boolean(),
});
export type MessagePage = z.infer<typeof messagePageSchema>;

export const messageReadersSchema = z.object({
  read: z.array(messagePersonSchema),
  unread: z.array(messagePersonSchema),
});
export type MessageReaders = z.infer<typeof messageReadersSchema>;

export const quickPickListSchema = z.object({ picks: z.array(quickPickSchema) });
export const messagePeopleSchema = z.object({ people: z.array(messagePersonSchema) });
