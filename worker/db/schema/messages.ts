// Messages: conversations, who is in them, and what was said.
import { sql } from "drizzle-orm";
import { index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { conversationKinds } from "../../../shared/messages";
import { users } from "./access";
import { baseColumns, oneOf, timestamptz } from "../conventions";

// A direct chat (exactly two people; `direct_key` is their two ids in order, so
// opening a chat with someone again finds the same one), a group (a name and
// members) or the one Announcements channel, made the first time it is read.
// Everyone active is in Announcements, so it keeps no member rows except for
// read markers.
export const conversations = pgTable(
  "conversations",
  {
    ...baseColumns(),
    kind: text("kind", { enum: conversationKinds }).notNull(),
    name: text("name").notNull().default(""),
    directKey: text("direct_key"),
    // The newest message's time, for ordering the list.
    lastMessageAt: timestamptz("last_message_at"),
  },
  (table) => [
    uniqueIndex("conversations_direct_key_idx").on(table.directKey).where(sql`${table.directKey} is not null`),
    uniqueIndex("conversations_announcement_idx").on(table.kind).where(sql`${table.kind} = 'announcement'`),
    oneOf("conversations_kind_check", table.kind, conversationKinds),
  ],
).enableRLS();

// A person in a conversation. They see messages sent from `joined_at` (no
// history for someone added later) until `left_at`; after leaving they keep
// reading what they saw but get nothing new. `last_read_at` is their read
// marker. Announcements only ever hold read markers.
export const conversationMembers = pgTable(
  "conversation_members",
  {
    ...baseColumns(),
    conversationId: uuid("conversation_id").notNull().references(() => conversations.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    joinedAt: timestamptz("joined_at").notNull().defaultNow(),
    leftAt: timestamptz("left_at"),
    lastReadAt: timestamptz("last_read_at"),
  },
  (table) => [
    uniqueIndex("conversation_members_member_idx").on(table.conversationId, table.userId),
    index("conversation_members_user_idx").on(table.userId),
  ],
).enableRLS();

// A message. Edits set `edited_at`; a delete sets `deleted_at` and the text is
// no longer shown (soft delete only). `pinned_at`: a pinned
// announcement.
export const chatMessages = pgTable(
  "chat_messages",
  {
    ...baseColumns(),
    conversationId: uuid("conversation_id").notNull().references(() => conversations.id),
    senderId: uuid("sender_id").notNull().references(() => users.id),
    body: text("body").notNull(),
    editedAt: timestamptz("edited_at"),
    deletedAt: timestamptz("deleted_at"),
    pinnedAt: timestamptz("pinned_at"),
  },
  (table) => [
    index("chat_messages_conversation_idx").on(table.conversationId, table.createdAt),
  ],
).enableRLS();
