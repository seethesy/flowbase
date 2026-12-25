import { and, asc, desc, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { roleKeysBasedOn, roleLabelOf, type Actor } from "../../../shared/access";
import { can } from "../../../shared/policy";
import {
  MAX_PINNED,
  MESSAGE_PAGE_SIZE,
  withinEditWindow,
  type ChatMessage,
  type ConversationDetail,
  type ConversationKind,
  type ConversationList,
  type ConversationSummary,
  type MessagePage,
  type MessagePerson,
  type MessageReaders,
  type NewGroupInput,
  type QuickPick,
  type QuickPickRef,
} from "../../../shared/messages";
import { addLocalDays, businessTimeToUtc, businessToday, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import {
  chatMessages,
  conversationMembers,
  conversations,
  events,
  eventShifts,
  eventStaffSlots,
  users,
} from "../../db/schema";
import { emitDomainEvent } from "../../jobs/queue";
import { ApiError, forbidden, notFound } from "../../hono";

// Messages: direct chats, groups and the one Announcements
// channel. Every active signed-in user may message any other. A member sees
// what was sent while they were in the conversation; nobody else reads it, an
// Admin included (Admins manage groups and post announcements).
//
// Writes return the people whose open Messages page should hear of the change
// (`ping`); the route sends them a ping on their own Realtime topic.

export type Written<T> = { value: T; ping: string[] };

// Admins (a custom role based on Admin counts): the roles that manage settings.
const isAdmin = (actor: Actor) => can(actor, "settings.manage");
const adminRoles = () => roleKeysBasedOn(["admin"]);
// Someone who can sign in and use Messages.
const activeUser = and(eq(users.status, "active"), eq(users.hasAccount, true), isNull(users.archivedAt))!;
// A timestamp column read as ISO 8601 text from raw SQL.
const iso = (value: SQL | unknown) => sql<string>`to_json(${value})#>>'{}'`;
const isoOf = (value: string | Date | null | undefined) => (value ? new Date(value).toISOString() : null);
const invalid = (message: string) => new ApiError(400, "INVALID_REQUEST", message);

type Person = { id: string; name: string; role: string };
const personOf = (row: Person): MessagePerson => ({ id: row.id, name: row.name, role: roleLabelOf(row.role) });

async function activePeople(db: DbLike, ids?: string[]) {
  if (ids && !ids.length) return [];
  return db
    .select({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .where(ids ? and(activeUser, inArray(users.id, ids)) : activeUser)
    .orderBy(asc(users.name));
}

// Everyone the viewer can start a chat with.
export async function messagePeople(db: DbLike, actor: Actor) {
  const people = await activePeople(db);
  return { people: people.filter((person) => person.id !== actor.userId).map(personOf) };
}

// The one Announcements channel, made the first time anyone reads it. Someone
// else may make it at the same moment: theirs is read then.
export async function announcementsChannel(db: DbLike) {
  const find = async () => (await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.kind, "announcement"), isNull(conversations.archivedAt)))
    .limit(1))[0];
  const found = await find();
  if (found) return found;
  await db
    .insert(conversations)
    .values({ kind: "announcement", name: "Announcements" })
    .onConflictDoNothing();
  return find();
}

type Conversation = typeof conversations.$inferSelect;
type Membership = typeof conversationMembers.$inferSelect;
// The viewer's place in a conversation: for Announcements every active user is
// in (their row, if any, only holds their read marker).
type Access = { conversation: Conversation; member: Membership | null; current: boolean; since: Date | null; until: Date | null };

async function accessTo(db: DbLike, actor: Actor, conversationId: string): Promise<Access> {
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), isNull(conversations.archivedAt)));
  if (!conversation) throw notFound("Conversation");
  const [member] = await db
    .select()
    .from(conversationMembers)
    .where(and(eq(conversationMembers.conversationId, conversationId), eq(conversationMembers.userId, actor.userId), isNull(conversationMembers.archivedAt)));
  if (conversation.kind === "announcement") return { conversation, member: member ?? null, current: true, since: null, until: null };
  // Non-members can't read it, and can't tell it from one that doesn't exist.
  if (!member) throw forbidden();
  return { conversation, member, current: member.leftAt === null, since: member.joinedAt, until: member.leftAt };
}

// What a member may read: sent while they were in it.
const visibleTo = (access: Pick<Access, "since" | "until">) =>
  and(
    access.since ? sql`${chatMessages.createdAt} >= ${access.since.toISOString()}::timestamptz` : undefined,
    access.until ? sql`${chatMessages.createdAt} <= ${access.until.toISOString()}::timestamptz` : undefined,
  );

// ---------------------------------------------------------------------------
// The list (left column) and the sidebar badge.

type ListRow = {
  id: string;
  kind: ConversationKind;
  name: string;
  left: boolean;
  last_at: string | null;
  last_body: string | null;
  last_deleted: boolean | null;
  last_sender_id: string | null;
  last_sender_name: string | null;
  unread: number;
  member_count: number;
  other_id: string | null;
  other_name: string | null;
  other_role: string | null;
  order_at: string | null;
};

export async function listConversations(db: DbLike, actor: Actor): Promise<ConversationList> {
  const announcements = await announcementsChannel(db);
  const me = actor.userId;
  const rows = (await db.execute(sql`
    with mine as (
      select c.id, c.kind, c.name, c.last_message_at, c.created_at,
        m.joined_at as since, m.left_at as until,
        greatest(m.joined_at, coalesce(m.last_read_at, m.joined_at)) as read_to
      from ${conversationMembers} m
      join ${conversations} c on c.id = m.conversation_id and c.archived_at is null
      where m.user_id = ${me} and m.archived_at is null and c.kind <> 'announcement'
      union all
      select c.id, c.kind, c.name, c.last_message_at, c.created_at, null, null,
        coalesce((select r.last_read_at from ${conversationMembers} r
          where r.conversation_id = c.id and r.user_id = ${me} and r.archived_at is null), u.created_at)
      from ${conversations} c, ${users} u
      where c.id = ${announcements.id} and u.id = ${me}
    )
    select mine.id, mine.kind, mine.name, mine.until is not null as left,
      ${iso(sql`last.created_at`)} as last_at, last.body as last_body, last.deleted_at is not null as last_deleted,
      last.sender_id as last_sender_id, sender.name as last_sender_name,
      (case when mine.until is not null then 0 else (
        select count(*) from ${chatMessages} n
        where n.conversation_id = mine.id and n.archived_at is null and n.deleted_at is null
          and n.sender_id <> ${me} and n.created_at > mine.read_to
      ) end)::int as unread,
      (case when mine.kind = 'announcement' then (select count(*) from ${users} a
          where a.status = 'active' and a.has_account and a.archived_at is null)
        else (select count(*) from ${conversationMembers} cm join ${users} a on a.id = cm.user_id
          where cm.conversation_id = mine.id and cm.left_at is null and cm.archived_at is null
            and a.status = 'active' and a.has_account and a.archived_at is null) end)::int as member_count,
      other.id as other_id, other.name as other_name, other.role as other_role,
      ${iso(sql`coalesce(last.created_at, mine.created_at)`)} as order_at
    from mine
    left join lateral (
      select * from ${chatMessages} x
      where x.conversation_id = mine.id and x.archived_at is null
        and (mine.since is null or x.created_at >= mine.since)
        and (mine.until is null or x.created_at <= mine.until)
      order by x.created_at desc, x.id desc limit 1
    ) last on true
    left join ${users} sender on sender.id = last.sender_id
    left join lateral (
      select o.id, o.name, o.role from ${conversationMembers} om join ${users} o on o.id = om.user_id
      where mine.kind = 'direct' and om.conversation_id = mine.id and om.user_id <> ${me}
      limit 1
    ) other on true
  `)) as unknown as ListRow[];
  const conversationsList = rows
    .map((row): ConversationSummary & { orderAt: string } => ({
      id: row.id,
      kind: row.kind,
      name: row.kind === "direct" ? (row.other_name ?? "") : row.name,
      otherPerson: row.other_id ? personOf({ id: row.other_id, name: row.other_name ?? "", role: row.other_role ?? "" }) : null,
      memberCount: row.member_count,
      lastMessage: row.last_at
        ? {
            senderName: row.last_sender_name ?? "",
            mine: row.last_sender_id === me,
            body: row.last_deleted ? "" : (row.last_body ?? ""),
            deleted: Boolean(row.last_deleted),
            sentAt: isoOf(row.last_at)!,
          }
        : null,
      unread: row.unread,
      canPost: !row.left && (row.kind !== "announcement" || isAdmin(actor)),
      left: row.left,
      orderAt: row.order_at ?? "",
    }))
    // A direct chat with nothing said yet stays out of the list until someone writes.
    .filter((row) => row.kind !== "direct" || row.lastMessage)
    .sort((a, b) => (a.kind === "announcement" ? -1 : b.kind === "announcement" ? 1 : b.orderAt.localeCompare(a.orderAt)));
  return {
    conversations: conversationsList.map((row) => {
      const { orderAt, ...rest } = row;
      void orderAt;
      return rest;
    }),
    unreadTotal: conversationsList.reduce((total, row) => total + row.unread, 0),
  };
}

export async function getConversation(db: DbLike, actor: Actor, conversationId: string): Promise<ConversationDetail> {
  const access = await accessTo(db, actor, conversationId);
  const { conversations: list } = await listConversations(db, actor);
  const summary = list.find((row) => row.id === conversationId);
  const members =
    access.conversation.kind === "announcement"
      ? await activePeople(db)
      : await db
          .select({ id: users.id, name: users.name, role: users.role })
          .from(conversationMembers)
          .innerJoin(users, eq(users.id, conversationMembers.userId))
          .where(and(eq(conversationMembers.conversationId, conversationId), isNull(conversationMembers.leftAt), isNull(conversationMembers.archivedAt), activeUser))
          .orderBy(asc(users.name));
  const other = access.conversation.kind === "direct" ? members.find((person) => person.id !== actor.userId) : undefined;
  const directOther = access.conversation.kind === "direct" && !other
    ? (await db.select({ id: users.id, name: users.name, role: users.role }).from(conversationMembers)
        .innerJoin(users, eq(users.id, conversationMembers.userId))
        .where(and(eq(conversationMembers.conversationId, conversationId), ne(conversationMembers.userId, actor.userId))))[0]
    : other;
  return {
    id: access.conversation.id,
    kind: access.conversation.kind,
    name: access.conversation.kind === "direct" ? (directOther?.name ?? "") : access.conversation.name,
    otherPerson: directOther ? personOf(directOther) : null,
    memberCount: members.length,
    lastMessage: summary?.lastMessage ?? null,
    unread: summary?.unread ?? 0,
    canPost: access.current && (access.conversation.kind !== "announcement" || isAdmin(actor)),
    left: !access.current,
    members: members.map(personOf),
    createdBy: access.conversation.createdBy,
    canManage: access.conversation.kind === "group" && access.current && (isAdmin(actor) || access.conversation.createdBy === actor.userId),
  };
}

// ---------------------------------------------------------------------------
// Starting conversations.

const directKeyOf = (a: string, b: string) => [a, b].sort().join(":");

// Opens the direct chat with someone, reusing the one the two already have.
export async function openDirect(db: DbLike, actor: Actor, userId: string): Promise<Written<ConversationDetail>> {
  if (userId === actor.userId) throw invalid("Choose someone other than yourself.");
  const [person] = await activePeople(db, [userId]);
  if (!person) throw invalid("Choose someone who can sign in.");
  const key = directKeyOf(actor.userId, userId);
  await db.transaction(async (tx) => {
    const [made] = await tx
      .insert(conversations)
      .values({ kind: "direct", directKey: key, createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoNothing()
      .returning();
    if (!made) return;
    await tx.insert(conversationMembers).values([actor.userId, userId].map((id) => ({
      conversationId: made.id, userId: id, createdBy: actor.userId, updatedBy: actor.userId,
    })));
  });
  const [conversation] = await db.select().from(conversations).where(eq(conversations.directKey, key));
  // Someone who left can't leave a direct chat, but rejoin it if they did.
  await db
    .update(conversationMembers)
    .set({ leftAt: null, updatedBy: actor.userId })
    .where(and(eq(conversationMembers.conversationId, conversation.id), sql`${conversationMembers.leftAt} is not null`));
  return { value: await getConversation(db, actor, conversation.id), ping: [] };
}

// The people a quick pick holds now.
async function expandPick(db: DbLike, pick: QuickPickRef): Promise<string[]> {
  if (pick.kind === "role")
    return (await db.select({ id: users.id }).from(users).where(and(activeUser, eq(users.role, pick.key)))).map((row) => row.id);
  if (pick.kind === "position")
    return (
      await db
        .select({ id: users.id })
        .from(users)
        .where(and(activeUser, sql`${users.positions} @> ${JSON.stringify([pick.key])}::jsonb`))
    ).map((row) => row.id);
  return workingOn(db, pick.key);
}

// Everyone active scheduled on a shift that starts on the business date.
async function workingOn(db: DbLike, date: string): Promise<string[]> {
  const from = businessTimeToUtc(date, "00:00");
  const to = businessTimeToUtc(addLocalDays(date, 1), "00:00");
  const rows = await db
    .selectDistinct({ id: users.id })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .innerJoin(users, eq(users.id, eventStaffSlots.assigneeId))
    .where(and(
      activeUser,
      isNull(eventStaffSlots.archivedAt),
      isNull(eventShifts.archivedAt),
      isNull(events.archivedAt),
      sql`${events.status} <> 'canceled'`,
      sql`${eventShifts.startsAt} >= ${from.toISOString()}::timestamptz`,
      sql`${eventShifts.startsAt} < ${to.toISOString()}::timestamptz`,
    ));
  return rows.map((row) => row.id);
}

// The quick picks New message offers: each role and position that has active
// people, and everyone working the next day with an event.
export async function quickPicks(db: DbLike, now = new Date()): Promise<{ picks: QuickPick[] }> {
  const people = await db.select({ id: users.id, role: users.role, positions: users.positions }).from(users).where(activeUser);
  const roles = new Map<string, number>();
  const positions = new Map<string, number>();
  for (const person of people) {
    roles.set(person.role, (roles.get(person.role) ?? 0) + 1);
    for (const position of new Set(person.positions)) positions.set(position, (positions.get(position) ?? 0) + 1);
  }
  const picks: QuickPick[] = [
    ...[...roles].map(([key, count]) => ({ kind: "role" as const, key, label: roleLabelOf(key), count })),
    ...[...positions].map(([key, count]) => ({ kind: "position" as const, key, label: key, count })),
  ].sort((a, b) => a.label.localeCompare(b.label));
  const from = businessTimeToUtc(businessToday(now), "00:00");
  const [next] = await db
    .select({ startsAt: eventShifts.startsAt })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .innerJoin(users, eq(users.id, eventStaffSlots.assigneeId))
    .where(and(
      activeUser,
      isNull(eventStaffSlots.archivedAt),
      isNull(eventShifts.archivedAt),
      isNull(events.archivedAt),
      sql`${events.status} <> 'canceled'`,
      sql`${eventShifts.startsAt} >= ${from.toISOString()}::timestamptz`,
    ))
    .orderBy(asc(eventShifts.startsAt))
    .limit(1);
  if (next) {
    const date = utcToBusinessTime(next.startsAt).date;
    const crew = await workingOn(db, date);
    picks.push({ kind: "working", key: date, label: `Working ${formatBusinessWeekdayDate(date)}`, count: crew.length });
  }
  return { picks };
}

// A group from people and quick picks; its creator is in it. The picks become
// members now and don't follow later role changes.
export async function createGroup(db: DbLike, actor: Actor, input: NewGroupInput & { name: string }): Promise<Written<ConversationDetail>> {
  const picked = (await Promise.all((input.picks ?? []).map((pick) => expandPick(db, pick)))).flat();
  const wanted = [...new Set([actor.userId, ...(input.userIds ?? []), ...picked])];
  const members = (await activePeople(db, wanted)).map((person) => person.id);
  if (!members.includes(actor.userId)) throw forbidden();
  if (members.length < 2) throw invalid("Nobody else is in that group right now. Choose people to add.");
  const id = await db.transaction(async (tx) => {
    const [made] = await tx
      .insert(conversations)
      .values({ kind: "group", name: input.name.trim(), createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await tx.insert(conversationMembers).values(members.map((userId) => ({
      conversationId: made.id, userId, createdBy: actor.userId, updatedBy: actor.userId,
    })));
    return made.id;
  });
  return { value: await getConversation(db, actor, id), ping: members.filter((userId) => userId !== actor.userId) };
}

// ---------------------------------------------------------------------------
// Members.

async function manageable(db: DbLike, conversationId: string) {
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), isNull(conversations.archivedAt)));
  if (!conversation) throw notFound("Conversation");
  if (conversation.kind !== "group") throw invalid("Only a group's members can change.");
  return conversation;
}
const canManage = (actor: Actor, conversation: Conversation) =>
  isAdmin(actor) || conversation.createdBy === actor.userId;

async function currentMembers(db: DbLike, conversationId: string) {
  return (
    await db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(and(eq(conversationMembers.conversationId, conversationId), isNull(conversationMembers.leftAt), isNull(conversationMembers.archivedAt)))
  ).map((row) => row.userId);
}

// Adds people to a group: they see what is sent from now on (no history).
export async function addMembers(db: DbLike, actor: Actor, conversationId: string, userIds: string[]): Promise<Written<ConversationDetail>> {
  const conversation = await manageable(db, conversationId);
  if (!canManage(actor, conversation)) throw forbidden();
  const people = (await activePeople(db, [...new Set(userIds)])).map((person) => person.id);
  if (!people.length) throw invalid("Choose people who can sign in.");
  const now = new Date();
  await db.transaction(async (tx) => {
    for (const userId of people)
      await tx
        .insert(conversationMembers)
        .values({ conversationId, userId, joinedAt: now, createdBy: actor.userId, updatedBy: actor.userId })
        .onConflictDoUpdate({
          target: [conversationMembers.conversationId, conversationMembers.userId],
          // Someone added back starts again from now: no history from before.
          set: { joinedAt: now, leftAt: null, lastReadAt: null, archivedAt: null, updatedBy: actor.userId },
          setWhere: sql`${conversationMembers.leftAt} is not null or ${conversationMembers.archivedAt} is not null`,
        });
  });
  return { value: await getConversation(db, actor, conversationId), ping: await currentMembers(db, conversationId) };
}

// Takes someone out of a group (its creator or an Admin), or leaves it (anyone).
// They keep reading what they saw.
export async function removeMember(db: DbLike, actor: Actor, conversationId: string, userId: string): Promise<Written<{ ok: true }>> {
  const conversation = await manageable(db, conversationId);
  if (userId !== actor.userId && !canManage(actor, conversation)) throw forbidden();
  const before = await currentMembers(db, conversationId);
  if (!before.includes(userId)) throw notFound("Member");
  await db
    .update(conversationMembers)
    .set({ leftAt: new Date(), updatedBy: actor.userId })
    .where(and(eq(conversationMembers.conversationId, conversationId), eq(conversationMembers.userId, userId)));
  return { value: { ok: true }, ping: before };
}

// ---------------------------------------------------------------------------
// Messages.

type MessageRow = typeof chatMessages.$inferSelect & { senderName: string; senderRole: string };

// Who an announcement goes to: every active user but its author.
async function audienceCount(db: DbLike, rows: MessageRow[]) {
  const counts = new Map<string, { read: number; of: number }>();
  if (!rows.length) return counts;
  const people = await db
    .select({ id: users.id, readTo: conversationMembers.lastReadAt })
    .from(users)
    .leftJoin(conversationMembers, and(
      eq(conversationMembers.userId, users.id),
      eq(conversationMembers.conversationId, rows[0].conversationId),
      isNull(conversationMembers.archivedAt),
    ))
    .where(activeUser);
  for (const row of rows) {
    const audience = people.filter((person) => person.id !== row.senderId);
    counts.set(row.id, {
      of: audience.length,
      read: audience.filter((person) => person.readTo && person.readTo.getTime() >= row.createdAt.getTime()).length,
    });
  }
  return counts;
}

function toMessage(actor: Actor, conversation: Conversation, row: MessageRow, readBy: { read: number; of: number } | null, now = new Date()): ChatMessage {
  const deleted = row.deletedAt !== null;
  const announcement = conversation.kind === "announcement";
  return {
    id: row.id,
    conversationId: row.conversationId,
    sender: personOf({ id: row.senderId, name: row.senderName, role: row.senderRole }),
    mine: row.senderId === actor.userId,
    body: deleted ? "" : row.body,
    sentAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    deleted,
    pinned: !deleted && row.pinnedAt !== null,
    canChange: !deleted && (announcement ? isAdmin(actor) : row.senderId === actor.userId && withinEditWindow(row.createdAt, now)),
    readBy: announcement && isAdmin(actor) ? readBy : null,
  };
}

const selectMessages = (db: DbLike) =>
  db
    .select({
      id: chatMessages.id,
      createdAt: chatMessages.createdAt,
      updatedAt: chatMessages.updatedAt,
      createdBy: chatMessages.createdBy,
      updatedBy: chatMessages.updatedBy,
      archivedAt: chatMessages.archivedAt,
      conversationId: chatMessages.conversationId,
      senderId: chatMessages.senderId,
      body: chatMessages.body,
      editedAt: chatMessages.editedAt,
      deletedAt: chatMessages.deletedAt,
      pinnedAt: chatMessages.pinnedAt,
      senderName: users.name,
      senderRole: users.role,
    })
    .from(chatMessages)
    .innerJoin(users, eq(users.id, chatMessages.senderId));

// A page of a conversation, newest last; `before` pages back from a message.
export async function listMessages(db: DbLike, actor: Actor, conversationId: string, before?: string): Promise<MessagePage> {
  const access = await accessTo(db, actor, conversationId);
  let cursor: { createdAt: Date; id: string } | undefined;
  if (before) {
    const [row] = await db
      .select({ createdAt: chatMessages.createdAt, id: chatMessages.id })
      .from(chatMessages)
      .where(and(eq(chatMessages.id, before), eq(chatMessages.conversationId, conversationId)));
    if (!row) throw notFound("Message");
    cursor = row;
  }
  const rows = await selectMessages(db)
    .where(and(
      eq(chatMessages.conversationId, conversationId),
      isNull(chatMessages.archivedAt),
      visibleTo(access),
      cursor
        ? sql`(${chatMessages.createdAt}, ${chatMessages.id}) < (${cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`
        : undefined,
    ))
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(MESSAGE_PAGE_SIZE + 1);
  const page = rows.slice(0, MESSAGE_PAGE_SIZE).reverse();
  const announcement = access.conversation.kind === "announcement";
  const pinnedRows = announcement && !cursor
    ? await selectMessages(db)
        .where(and(eq(chatMessages.conversationId, conversationId), isNull(chatMessages.archivedAt), isNull(chatMessages.deletedAt), sql`${chatMessages.pinnedAt} is not null`))
        .orderBy(desc(chatMessages.pinnedAt))
    : [];
  const counts = announcement && isAdmin(actor) ? await audienceCount(db, [...page, ...pinnedRows]) : new Map();
  const shown = (row: MessageRow) => toMessage(actor, access.conversation, row, counts.get(row.id) ?? null);
  return { messages: page.map(shown), pinned: pinnedRows.map(shown), hasMore: rows.length > MESSAGE_PAGE_SIZE };
}

async function messageById(db: DbLike, conversationId: string, messageId: string) {
  const [row] = await selectMessages(db).where(and(
    eq(chatMessages.id, messageId),
    eq(chatMessages.conversationId, conversationId),
    isNull(chatMessages.archivedAt),
  ));
  if (!row) throw notFound("Message");
  return row;
}

// Everyone who should hear of a change in a conversation.
async function audienceOf(db: DbLike, conversation: Conversation) {
  if (conversation.kind === "announcement") return (await activePeople(db)).map((person) => person.id);
  return currentMembers(db, conversation.id);
}

const firstLine = (body: string) => {
  const line = body.split("\n").find((each) => each.trim())?.trim() ?? "";
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

// Sends a message. Announcements: Admins only, may be pinned (up to three), and
// everyone active gets a bell notification with its first line.
export async function sendMessage(
  db: DbLike,
  actor: Actor,
  conversationId: string,
  input: { body: string; pinned?: boolean },
): Promise<Written<ChatMessage>> {
  const access = await accessTo(db, actor, conversationId);
  const announcement = access.conversation.kind === "announcement";
  if (!access.current) throw new ApiError(403, "FORBIDDEN", "You're no longer in this conversation.");
  if (announcement && !isAdmin(actor)) throw new ApiError(403, "FORBIDDEN", "Only Admins can post here.");
  if (input.pinned && !announcement) throw invalid("Only announcements can be pinned.");
  const audience = await audienceOf(db, access.conversation);
  const now = new Date();
  const id = await db.transaction(async (tx) => {
    if (input.pinned) await assertPinRoom(tx, conversationId);
    const [row] = await tx
      .insert(chatMessages)
      .values({
        conversationId,
        senderId: actor.userId,
        body: input.body,
        pinnedAt: input.pinned ? now : null,
        createdAt: now,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: chatMessages.id });
    await tx.update(conversations).set({ lastMessageAt: now }).where(eq(conversations.id, conversationId));
    await markReadIn(tx, actor, access, now);
    if (announcement) {
      const recipients = audience.filter((userId) => userId !== actor.userId);
      // A notification event names at most 200 people (notifyPayloadSchema).
      for (let start = 0; start < recipients.length; start += 200)
        await emitDomainEvent(tx, {
          name: "messages.announcement_posted",
          entityId: row.id,
          idempotencyKey: `event:messages.announcement_posted:${row.id}:${start}`,
          data: {
            recipientIds: recipients.slice(start, start + 200),
            title: firstLine(input.body) || "New announcement",
            body: "",
            link: `/messages/${conversationId}`,
          },
        });
    }
    return row.id;
  });
  const row = await messageById(db, conversationId, id);
  const counts = announcement ? await audienceCount(db, [row]) : new Map();
  return { value: toMessage(actor, access.conversation, row, counts.get(row.id) ?? null), ping: audience };
}

async function assertPinRoom(db: DbLike, conversationId: string) {
  const [{ pinned }] = await db
    .select({ pinned: sql<number>`count(*)::int` })
    .from(chatMessages)
    .where(and(eq(chatMessages.conversationId, conversationId), isNull(chatMessages.archivedAt), isNull(chatMessages.deletedAt), sql`${chatMessages.pinnedAt} is not null`));
  if (pinned >= MAX_PINNED) throw invalid(`Up to ${MAX_PINNED} announcements can be pinned. Unpin one first.`);
}

// Your own chat message within 15 minutes; any announcement, for Admins.
async function changeable(db: DbLike, actor: Actor, conversationId: string, messageId: string) {
  const access = await accessTo(db, actor, conversationId);
  const row = await messageById(db, conversationId, messageId);
  if (row.deletedAt) throw invalid("This message was deleted.");
  if (access.conversation.kind === "announcement") {
    if (!isAdmin(actor)) throw forbidden();
  } else {
    if (row.senderId !== actor.userId) throw forbidden();
    if (!access.current) throw new ApiError(403, "FORBIDDEN", "You're no longer in this conversation.");
    if (!withinEditWindow(row.createdAt))
      throw new ApiError(409, "EDIT_WINDOW_CLOSED", "Messages can be changed for 15 minutes after sending.");
  }
  return { access, row };
}

export async function editMessage(db: DbLike, actor: Actor, conversationId: string, messageId: string, body: string): Promise<Written<ChatMessage>> {
  const { access } = await changeable(db, actor, conversationId, messageId);
  await db
    .update(chatMessages)
    .set({ body, editedAt: new Date(), updatedBy: actor.userId })
    .where(eq(chatMessages.id, messageId));
  const row = await messageById(db, conversationId, messageId);
  const counts = access.conversation.kind === "announcement" ? await audienceCount(db, [row]) : new Map();
  return { value: toMessage(actor, access.conversation, row, counts.get(row.id) ?? null), ping: await audienceOf(db, access.conversation) };
}

export async function deleteMessage(db: DbLike, actor: Actor, conversationId: string, messageId: string): Promise<Written<ChatMessage>> {
  const { access } = await changeable(db, actor, conversationId, messageId);
  await db
    .update(chatMessages)
    .set({ deletedAt: new Date(), pinnedAt: null, updatedBy: actor.userId })
    .where(eq(chatMessages.id, messageId));
  const row = await messageById(db, conversationId, messageId);
  return { value: toMessage(actor, access.conversation, row, null), ping: await audienceOf(db, access.conversation) };
}

// Pins or unpins an announcement (Admins, up to three pinned).
export async function pinMessage(db: DbLike, actor: Actor, conversationId: string, messageId: string, pinned: boolean): Promise<Written<ChatMessage>> {
  const access = await accessTo(db, actor, conversationId);
  if (access.conversation.kind !== "announcement") throw invalid("Only announcements can be pinned.");
  if (!isAdmin(actor)) throw forbidden();
  const row = await messageById(db, conversationId, messageId);
  if (row.deletedAt) throw invalid("This message was deleted.");
  if (pinned && !row.pinnedAt) await assertPinRoom(db, conversationId);
  await db
    .update(chatMessages)
    .set({ pinnedAt: pinned ? (row.pinnedAt ?? new Date()) : null, updatedBy: actor.userId })
    .where(eq(chatMessages.id, messageId));
  const updated = await messageById(db, conversationId, messageId);
  const counts = await audienceCount(db, [updated]);
  return { value: toMessage(actor, access.conversation, updated, counts.get(updated.id) ?? null), ping: await audienceOf(db, access.conversation) };
}

// ---------------------------------------------------------------------------
// Read markers.

async function markReadIn(db: DbLike, actor: Actor, access: Access, now: Date) {
  if (!access.current) return;
  await db
    .insert(conversationMembers)
    .values({ conversationId: access.conversation.id, userId: actor.userId, joinedAt: now, lastReadAt: now, createdBy: actor.userId, updatedBy: actor.userId })
    .onConflictDoUpdate({
      target: [conversationMembers.conversationId, conversationMembers.userId],
      set: { lastReadAt: now, updatedBy: actor.userId },
    });
}

// Opening a conversation marks it read. For an announcement, the Admins'
// Read by counts change, so they hear of it too.
export async function markConversationRead(db: DbLike, actor: Actor, conversationId: string): Promise<Written<{ ok: true }>> {
  const access = await accessTo(db, actor, conversationId);
  await markReadIn(db, actor, access, new Date());
  const ping = access.conversation.kind === "announcement"
    ? (await db.select({ id: users.id }).from(users).where(and(activeUser, inArray(users.role, adminRoles())))).map((row) => row.id)
    : [];
  return { value: { ok: true }, ping: [...new Set([actor.userId, ...ping])] };
}

// Who has and hasn't read an announcement (Admins).
export async function messageReaders(db: DbLike, actor: Actor, conversationId: string, messageId: string): Promise<MessageReaders> {
  const access = await accessTo(db, actor, conversationId);
  if (access.conversation.kind !== "announcement" || !isAdmin(actor)) throw forbidden();
  const row = await messageById(db, conversationId, messageId);
  const people = await db
    .select({ id: users.id, name: users.name, role: users.role, readTo: conversationMembers.lastReadAt })
    .from(users)
    .leftJoin(conversationMembers, and(
      eq(conversationMembers.userId, users.id),
      eq(conversationMembers.conversationId, conversationId),
      isNull(conversationMembers.archivedAt),
    ))
    .where(and(activeUser, ne(users.id, row.senderId)))
    .orderBy(asc(users.name));
  const read = people.filter((person) => person.readTo && person.readTo.getTime() >= row.createdAt.getTime());
  const unread = people.filter((person) => !read.includes(person));
  return { read: read.map(personOf), unread: unread.map(personOf) };
}
