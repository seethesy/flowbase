import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { countingDb } from "../counting-db";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import { actorFor, type Role } from "../../../shared/access";
import type { NotificationInbox } from "../../../shared/notifications";
import type { ChatMessage, ConversationDetail, ConversationList, MessagePage, MessageReaders, QuickPick } from "../../../shared/messages";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs, type JobRegistry } from "../../../worker/jobs/queue";
import { createGroup, markConversationRead, openDirect, sendMessage } from "../../../worker/records/home/messages";

// Messages through the real routes and database: who is in a
// conversation and what they may read, role quick picks, read markers and
// unread counts, the edit window, and announcements with their bell
// notifications, Read by counts and pins.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => {} });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;

const people = {
  admin: "c8020000-0000-4000-8000-000000000001",
  manager: "c8020000-0000-4000-8000-000000000002",
  sam: "c8020000-0000-4000-8000-000000000003",
  casey: "c8020000-0000-4000-8000-000000000004",
  drew: "c8020000-0000-4000-8000-000000000005",
  kay: "c8020000-0000-4000-8000-000000000006",
  gone: "c8020000-0000-4000-8000-000000000007",
};
type Who = keyof typeof people;
const directory: [Who, Role, string[], "active" | "deactivated"][] = [
  ["admin", "admin", [], "active"],
  ["manager", "sales_manager", [], "active"],
  ["sam", "salesperson", [], "active"],
  ["casey", "staff", ["Bartender"], "active"],
  ["drew", "part_time_staff", ["Bartender", "Server"], "active"],
  ["kay", "kitchen_staff", [], "active"],
  ["gone", "kitchen_staff", ["Bartender"], "deactivated"],
];
const actorOf = (who: Who) => actorFor(people[who], directory.find(([name]) => name === who)![1]);
const signedInAs = (who: Who) => {
  const app = createApp({ withDb, resolveActor: async () => actorOf(who) });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const manager = signedInAs("manager");
const sam = signedInAs("sam");
const casey = signedInAs("casey");
const kay = signedInAs("kay");

let registry: JobRegistry;
const drain = async () => {
  for (let i = 0; i < 20; i += 1)
    if (!(await runDueJobs(db, registry, { env: { ...env, APP_URL: "https://flowbase.example" } as Bindings })).claimed) return;
};
const tables = sql`truncate table marketing_orders, chat_messages, conversation_members, conversations, notifications, notification_preferences, jobs, audit_log, event_staff_slots, event_shifts, event_salespeople, events, clients, users cascade`;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(
    directory.map(([name, role, positions, status], i) => ({
      id: people[name],
      email: `${name}@messages.example`,
      name: name[0].toUpperCase() + name.slice(1),
      role,
      positions,
      mobile: `20255580${String(i).padStart(2, "0")}`,
      status,
    })),
  );
  registry = createJobRegistry({ emailProvider: () => undefined });
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const list = (as: ReturnType<typeof signedInAs>) => as.send<ConversationList>("GET", "/api/messages");
const direct = (as: ReturnType<typeof signedInAs>, who: Who) => as.send<ConversationDetail>("POST", "/api/messages/direct", { userId: people[who] });
const post = (as: ReturnType<typeof signedInAs>, id: string, body: string, pinned = false) =>
  as.send<ChatMessage>("POST", `/api/messages/${id}/messages`, { body, pinned }, 201);
const read = (as: ReturnType<typeof signedInAs>, id: string) => as.send<MessagePage>("GET", `/api/messages/${id}/messages`);
const announcements = async () => (await list(admin)).conversations.find((row) => row.kind === "announcement")!;
// Ages a message and its conversation's memberships together, so the message
// still counts as sent after everyone joined.
const backdate = async (messageId: string, minutes: number) => {
  await db.execute(sql`update conversation_members set joined_at = joined_at - make_interval(mins => ${minutes})
    where conversation_id = (select conversation_id from chat_messages where id = ${messageId})`);
  await db.execute(sql`update chat_messages set created_at = created_at - make_interval(mins => ${minutes}) where id = ${messageId}`);
};

describe("direct messages", () => {
  it("a message from A to B reaches B's open page and adds 1 to B's unread total", async () => {
    const chat = await direct(sam, "casey");
    expect(chat.kind).toBe("direct");
    expect(chat.name).toBe("Casey");
    // A chat with nothing said yet stays out of the list until someone writes.
    expect((await list(casey)).conversations.filter((row) => row.kind === "direct")).toEqual([]);
    const sent = await sendMessage(db, actorOf("sam"), chat.id, { body: "Running 10 min late, parking now." });
    expect(sent.ping.sort()).toEqual([people.sam, people.casey].sort());
    const mine = await list(casey);
    expect(mine.unreadTotal).toBe(1);
    const row = mine.conversations.find((each) => each.id === chat.id)!;
    expect(row).toMatchObject({ kind: "direct", name: "Sam", unread: 1, canPost: true });
    expect(row.lastMessage).toMatchObject({ senderName: "Sam", mine: false, body: "Running 10 min late, parking now." });
    // Sam's own message counts as read for Sam.
    expect((await list(sam)).unreadTotal).toBe(0);
    // Opening it marks it read.
    const marked = await markConversationRead(db, actorOf("casey"), chat.id);
    expect(marked.ping).toEqual([people.casey]);
    expect((await list(casey)).unreadTotal).toBe(0);
    // The same two people get the same chat again, from either side.
    expect((await direct(casey, "sam")).id).toBe(chat.id);
    expect((await direct(sam, "casey")).id).toBe(chat.id);
  });

  it("refuses a chat with yourself, with someone who can't sign in, and lists only other active people", async () => {
    expect((await sam.call("POST", "/api/messages/direct", { userId: people.sam })).status).toBe(400);
    expect((await sam.call("POST", "/api/messages/direct", { userId: people.gone })).status).toBe(400);
    const { people: others } = await sam.send<{ people: { id: string }[] }>("GET", "/api/messages/people");
    expect(others.map((person) => person.id)).not.toContain(people.sam);
    expect(others.map((person) => person.id)).not.toContain(people.gone);
    expect(others).toHaveLength(5);
  });

  it("your own message can be edited or deleted for 15 minutes, then not", async () => {
    const chat = await direct(sam, "casey");
    const sent = await post(sam, chat.id, "Thanks for covering Sunday");
    expect(sent.canChange).toBe(true);
    const edited = await sam.send<ChatMessage>("PATCH", `/api/messages/${chat.id}/messages/${sent.id}`, { body: "Thanks for covering Sunday!" });
    expect(edited).toMatchObject({ body: "Thanks for covering Sunday!", deleted: false });
    expect(edited.editedAt).not.toBeNull();
    // Someone else can't edit it, even within the window.
    expect((await casey.call("PATCH", `/api/messages/${chat.id}/messages/${sent.id}`, { body: "nope" })).status).toBe(403);
    await backdate(sent.id, 16);
    const late = await sam.call("PATCH", `/api/messages/${chat.id}/messages/${sent.id}`, { body: "too late" });
    expect(late.status).toBe(409);
    expect((await read(casey, chat.id)).messages[0]).toMatchObject({ body: "Thanks for covering Sunday!", canChange: false });
    expect((await sam.call("DELETE", `/api/messages/${chat.id}/messages/${sent.id}`)).status).toBe(409);
    // Within the window a delete keeps the row and hides the text.
    const second = await post(sam, chat.id, "oops wrong chat");
    const deleted = await sam.send<ChatMessage>("DELETE", `/api/messages/${chat.id}/messages/${second.id}`);
    expect(deleted).toMatchObject({ deleted: true, body: "", canChange: false });
    const page = await read(casey, chat.id);
    expect(page.messages.map((message) => [message.body, message.deleted])).toEqual([["Thanks for covering Sunday!", false], ["", true]]);
    // A deleted message isn't unread for anyone.
    expect((await list(casey)).conversations.find((row) => row.id === chat.id)!.lastMessage).toMatchObject({ deleted: true, body: "" });
  });

  it("refuses an empty message and one over 4,000 characters", async () => {
    const chat = await direct(sam, "casey");
    expect((await sam.call("POST", `/api/messages/${chat.id}/messages`, { body: "   \n " })).status).toBe(400);
    expect((await sam.call("POST", `/api/messages/${chat.id}/messages`, { body: "x".repeat(4001) })).status).toBe(400);
    await post(sam, chat.id, "🎉".repeat(10));
  });
});

describe("groups", () => {
  it("a group made with the Kitchen staff role holds every active Kitchen staff user now", async () => {
    const picks = await admin.send<{ picks: QuickPick[] }>("GET", "/api/messages/quick-picks");
    expect(picks.picks.find((pick) => pick.kind === "role" && pick.key === "kitchen_staff")).toMatchObject({ label: "Kitchen Staff", count: 1 });
    expect(picks.picks.find((pick) => pick.kind === "position" && pick.key === "Bartender")).toMatchObject({ label: "Bartender", count: 2 });
    expect(picks.picks.find((pick) => pick.kind === "position" && pick.key === "Server")).toMatchObject({ count: 1 });
    const group = await admin.send<ConversationDetail>("POST", "/api/messages/groups", { name: "Kitchen", picks: [{ kind: "role", key: "kitchen_staff" }] }, 201);
    expect(group.kind).toBe("group");
    expect(group.members.map((member) => member.id).sort()).toEqual([people.admin, people.kay].sort());
    expect(group.canManage).toBe(true);
    // A new kitchen staff member later is not added: the group doesn't follow role changes.
    await db.update(schema.users).set({ role: "kitchen_staff" }).where(eq(schema.users.id, people.drew));
    expect((await admin.send<ConversationDetail>("GET", `/api/messages/${group.id}`)).memberCount).toBe(2);
    // A position pick, plus people by hand; the creator is always in.
    const crew = await sam.send<ConversationDetail>("POST", "/api/messages/groups", {
      name: "Bartenders", userIds: [people.manager], picks: [{ kind: "position", key: "Bartender" }],
    }, 201);
    expect(crew.members.map((member) => member.id).sort()).toEqual([people.sam, people.manager, people.casey, people.drew].sort());
  });

  it("a non-member can't list, send to, or hear of a group", async () => {
    const group = await admin.send<ConversationDetail>("POST", "/api/messages/groups", { name: "Leads", userIds: [people.sam] }, 201);
    const sent = await sendMessage(db, actorOf("admin"), group.id, { body: "Short ribs confirmed." });
    expect(sent.ping.sort()).toEqual([people.admin, people.sam].sort());
    expect((await manager.call("GET", `/api/messages/${group.id}/messages`)).status).toBe(403);
    expect((await manager.call("GET", `/api/messages/${group.id}`)).status).toBe(403);
    expect((await manager.call("POST", `/api/messages/${group.id}/messages`, { body: "hi" })).status).toBe(403);
    expect((await list(manager)).conversations.map((row) => row.id)).not.toContain(group.id);
    // Members do read it.
    expect((await read(sam, group.id)).messages.map((message) => message.body)).toEqual(["Short ribs confirmed."]);
  });

  it("someone added later sees only what comes after; someone who left keeps what they saw", async () => {
    const group = await admin.send<ConversationDetail>("POST", "/api/messages/groups", { name: "Sat crew", userIds: [people.sam] }, 201);
    await post(admin, group.id, "Call time is 3:30 at the loading dock.");
    // Only the creator or an Admin adds people.
    expect((await sam.call("POST", `/api/messages/${group.id}/members`, { userIds: [people.casey] })).status).toBe(403);
    const added = await admin.send<ConversationDetail>("POST", `/api/messages/${group.id}/members`, { userIds: [people.casey] });
    expect(added.members.map((member) => member.id)).toContain(people.casey);
    expect((await read(casey, group.id)).messages).toEqual([]);
    await post(admin, group.id, "Black shirts.");
    expect((await read(casey, group.id)).messages.map((message) => message.body)).toEqual(["Black shirts."]);
    expect((await read(sam, group.id)).messages.map((message) => message.body)).toEqual(["Call time is 3:30 at the loading dock.", "Black shirts."]);
    // Sam leaves (anyone may leave): keeps reading what was there, nothing new.
    await sam.send("DELETE", `/api/messages/${group.id}/members/${people.sam}`);
    await post(admin, group.id, "Bring the banner.");
    const after = await read(sam, group.id);
    expect(after.messages.map((message) => message.body)).toEqual(["Call time is 3:30 at the loading dock.", "Black shirts."]);
    expect((await sam.call("POST", `/api/messages/${group.id}/messages`, { body: "still here?" })).status).toBe(403);
    const row = (await list(sam)).conversations.find((each) => each.id === group.id)!;
    expect(row).toMatchObject({ left: true, canPost: false, unread: 0 });
    // Casey can't take Admin out; Admin takes Casey out.
    expect((await casey.call("DELETE", `/api/messages/${group.id}/members/${people.admin}`)).status).toBe(403);
    await admin.send("DELETE", `/api/messages/${group.id}/members/${people.casey}`);
    expect((await admin.send<ConversationDetail>("GET", `/api/messages/${group.id}`)).members.map((member) => member.id)).toEqual([people.admin]);
  });

  it("a Working <date> pick holds everyone scheduled that day", async () => {
    const [clientRow] = await db.insert(schema.clients).values({ name: "Juniper", kind: "organization" }).returning();
    const [event] = await db.insert(schema.events).values({
      title: "Gala", clientId: clientRow.id, startsAt: new Date("2026-12-13T22:00:00Z"), endsAt: new Date("2026-12-14T03:00:00Z"), status: "preparation",
    } as typeof schema.events.$inferInsert).returning();
    const [shift] = await db.insert(schema.eventShifts).values({ eventId: event.id, kind: "event_day", startsAt: new Date("2026-12-13T20:30:00Z"), endsAt: new Date("2026-12-14T03:00:00Z") }).returning();
    await db.insert(schema.eventStaffSlots).values([
      { shiftId: shift.id, position: "Bartender", department: "service", assigneeId: people.casey },
      { shiftId: shift.id, position: "Server", department: "service", assigneeId: people.drew },
      { shiftId: shift.id, position: "Server", department: "service", assigneeId: null },
    ] as (typeof schema.eventStaffSlots.$inferInsert)[]);
    const group = await createGroup(db, actorOf("admin"), { name: "Sat Dec 13 crew", picks: [{ kind: "working", key: "2026-12-13" }] });
    expect(group.value.members.map((member) => member.id).sort()).toEqual([people.admin, people.casey, people.drew].sort());
    expect(group.ping.sort()).toEqual([people.casey, people.drew].sort());
    const empty = await admin.call("POST", "/api/messages/groups", { name: "Nobody", picks: [{ kind: "working", key: "2026-12-20" }] });
    expect(empty.status).toBe(400);
  });
});

describe("announcements", () => {
  it("makes the channel the first time Messages is read, and only then", async () => {
    const counted = countingDb(client);
    const app = createApp({ withDb: (_env, run) => run(counted.db), resolveActor: async () => actorOf("casey") });
    const inserts = async () => (await counted.during(async () => {
      expect((await app.request("/api/messages", {}, env)).status).toBe(200);
    })).filter((query) => query.startsWith("insert"));
    expect(await inserts()).toHaveLength(1);
    expect(await inserts()).toEqual([]);
    expect(await db.select().from(schema.conversations).where(eq(schema.conversations.kind, "announcement"))).toHaveLength(1);
  });

  it("an Admin's post reaches every active user's bell and raises the channel's unread count", async () => {
    const channel = await announcements();
    expect(channel).toMatchObject({ name: "Announcements", canPost: true, memberCount: 6 });
    const posted = await post(admin, channel.id, "Holiday party for the team is Dec 21 at 7 PM.\nPartners welcome!");
    expect(posted.readBy).toEqual({ read: 0, of: 5 });
    await drain();
    const inbox = await casey.send<NotificationInbox>("GET", "/api/notifications");
    expect(inbox.unreadCount).toBe(1);
    expect(inbox.notifications[0]).toMatchObject({ type: "announcement", title: "Holiday party for the team is Dec 21 at 7 PM.", link: `/messages/${channel.id}` });
    const rows = await db.select().from(schema.notifications);
    expect(rows.map((row) => row.userId).sort()).toEqual([people.manager, people.sam, people.casey, people.drew, people.kay].sort());
    const mine = await list(kay);
    expect(mine.conversations[0]).toMatchObject({ kind: "announcement", unread: 1, canPost: false });
    expect(mine.unreadTotal).toBe(1);
    expect((await list(admin)).unreadTotal).toBe(0);
  });

  it("everyone else reads the channel but can't post there", async () => {
    const channel = await announcements();
    const refused = await casey.call("POST", `/api/messages/${channel.id}/messages`, { body: "Can I post?" });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toBe("Only Admins can post here.");
    const detail = await casey.send<ConversationDetail>("GET", `/api/messages/${channel.id}`);
    expect(detail).toMatchObject({ kind: "announcement", canPost: false, left: false, canManage: false });
    expect(detail.members).toHaveLength(6);
  });

  it("after two of five people open it, the Admin sees Read by 2 of 5 and who has and hasn't", async () => {
    const channel = await announcements();
    const posted = await post(admin, channel.id, "Reminder: closed Dec 24 and 25.");
    await casey.send("POST", `/api/messages/${channel.id}/read`, {});
    await kay.send("POST", `/api/messages/${channel.id}/read`, {});
    const page = await read(admin, channel.id);
    expect(page.messages[0].readBy).toEqual({ read: 2, of: 5 });
    // Non-Admins see no count.
    expect((await read(sam, channel.id)).messages[0].readBy).toBeNull();
    const readers = await admin.send<MessageReaders>("GET", `/api/messages/${channel.id}/messages/${posted.id}/readers`);
    expect(readers.read.map((person) => person.name).sort()).toEqual(["Casey", "Kay"]);
    expect(readers.unread.map((person) => person.name).sort()).toEqual(["Drew", "Manager", "Sam"]);
    expect((await sam.call("GET", `/api/messages/${channel.id}/messages/${posted.id}/readers`)).status).toBe(403);
    // A later post isn't read by the people who opened the channel before it.
    const later = await post(admin, channel.id, "Shifts on the 26th are on the schedule.");
    expect(later.readBy).toEqual({ read: 0, of: 5 });
  });

  it("a pinned announcement stays at the top after newer ones arrive, up to three pins", async () => {
    const channel = await announcements();
    const pinned = await post(admin, channel.id, "Holiday party Dec 21.", true);
    expect(pinned.pinned).toBe(true);
    await post(admin, channel.id, "Reminder: closed Dec 24 and 25.");
    await post(admin, channel.id, "Parking lot B is closed Friday.");
    const page = await read(casey, channel.id);
    expect(page.pinned.map((message) => message.body)).toEqual(["Holiday party Dec 21."]);
    expect(page.messages.map((message) => message.body)).toEqual(["Holiday party Dec 21.", "Reminder: closed Dec 24 and 25.", "Parking lot B is closed Friday."]);
    await post(admin, channel.id, "Second pin", true);
    await post(admin, channel.id, "Third pin", true);
    expect((await admin.call("POST", `/api/messages/${channel.id}/messages`, { body: "Fourth pin", pinned: true })).status).toBe(400);
    // Unpin, pin another from the Pin action; only Admins.
    await admin.send<ChatMessage>("POST", `/api/messages/${channel.id}/messages/${pinned.id}/pin`, { pinned: false });
    const third = (await read(admin, channel.id)).messages.find((message) => message.body === "Parking lot B is closed Friday.")!;
    expect((await casey.call("POST", `/api/messages/${channel.id}/messages/${third.id}/pin`, { pinned: true })).status).toBe(403);
    await admin.send<ChatMessage>("POST", `/api/messages/${channel.id}/messages/${third.id}/pin`, { pinned: true });
    expect((await read(casey, channel.id)).pinned.map((message) => message.body)).toEqual(["Parking lot B is closed Friday.", "Third pin", "Second pin"]);
  });

  it("Admins edit or delete an announcement at any time; a deleted one loses its pin", async () => {
    const channel = await announcements();
    const posted = await post(admin, channel.id, "Staff meeting Monday", true);
    await backdate(posted.id, 60 * 24);
    const edited = await admin.send<ChatMessage>("PATCH", `/api/messages/${channel.id}/messages/${posted.id}`, { body: "Staff meeting Tuesday" });
    expect(edited).toMatchObject({ body: "Staff meeting Tuesday", pinned: true });
    expect(edited.editedAt).not.toBeNull();
    expect((await casey.call("DELETE", `/api/messages/${channel.id}/messages/${posted.id}`)).status).toBe(403);
    await admin.send<ChatMessage>("DELETE", `/api/messages/${channel.id}/messages/${posted.id}`);
    const page = await read(casey, channel.id);
    expect(page.pinned).toEqual([]);
    expect(page.messages[0]).toMatchObject({ deleted: true, body: "", pinned: false });
  });
});

describe("access", () => {
  it("a deactivated user is out of the people list and of new groups; the Admin can't read a direct chat they're not in", async () => {
    const chat = await direct(sam, "casey");
    await post(sam, chat.id, "private");
    expect((await admin.call("GET", `/api/messages/${chat.id}/messages`)).status).toBe(403);
    expect((await admin.call("GET", `/api/messages/${chat.id}`)).status).toBe(403);
    const group = await admin.send<ConversationDetail>("POST", "/api/messages/groups", { name: "Everyone", userIds: [people.gone, people.sam] }, 201);
    expect(group.members.map((member) => member.id)).not.toContain(people.gone);
    const opened = await openDirect(db, actorOf("sam"), people.casey);
    expect(opened.ping).toEqual([]);
  });
});
