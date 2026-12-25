import { Hono } from "hono";
import { id as idSchema } from "../../../shared/schema-primitives";
import {
  addMembersInputSchema,
  directInputSchema,
  editMessageInputSchema,
  newGroupInputSchema,
  pinMessageInputSchema,
  sendMessageInputSchema,
} from "../../../shared/messages";
import { requirePermission } from "../../auth";
import {
  afterResponse,
  idParam,
  notFound,
  parseBody,
  queryParam,
  recordRunner,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import { publishMessagePings } from "../../realtime";
import {
  addMembers,
  createGroup,
  deleteMessage,
  editMessage,
  getConversation,
  listConversations,
  listMessages,
  markConversationRead,
  messagePeople,
  messageReaders,
  openDirect,
  pinMessage,
  quickPicks,
  removeMember,
  sendMessage,
  type Written,
} from "../../records/home/messages";
import { errorFields } from "../../errors";


// Messages, mounted at /api/messages. Every signed-in user may
// message any other; the record functions check who is in each conversation.
// A write pings the conversation's members on their own Realtime topics after
// the response (the general "changed" ping skips /api/messages, see
// worker/realtime.ts), and a failed ping is only logged: the page polls too.
export function messageRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const guard = requirePermission("messages.use");

  const pinged = async <T>(c: AppContext, conversationId: (value: T) => string, written: Written<T>) => {
    const id = conversationId(written.value);
    await afterResponse(
      c,
      publishMessagePings(c.env, id, written.ping).catch((error: unknown) =>
        console.error(JSON.stringify({
          event: "message_ping_failed",
          requestId: c.get("requestId"),
          ...errorFields(error),
        })),
      ),
    );
    return written.value;
  };

  routes.get("/", guard, async (c) => c.json(await record(c, (db, actor) => listConversations(db, actor))));
  routes.get("/people", guard, async (c) => c.json(await record(c, (db, actor) => messagePeople(db, actor))));
  routes.get("/quick-picks", guard, async (c) => c.json(await record(c, (db) => quickPicks(db))));
  routes.post("/direct", guard, async (c) => {
    const input = await parseBody(c, directInputSchema);
    const written = await record(c, (db, actor) => openDirect(db, actor, input.userId));
    return c.json(await pinged(c, (value) => value.id, written));
  });
  routes.post("/groups", guard, async (c) => {
    const input = await parseBody(c, newGroupInputSchema);
    const written = await record(c, (db, actor) => createGroup(db, actor, input));
    return c.json(await pinged(c, (value) => value.id, written), 201);
  });
  routes.get("/:id", guard, async (c) => {
    const id = idParam(c, "Conversation");
    return c.json(await record(c, (db, actor) => getConversation(db, actor, id)));
  });
  routes.post("/:id/read", guard, async (c) => {
    const id = idParam(c, "Conversation");
    const written = await record(c, (db, actor) => markConversationRead(db, actor, id));
    return c.json(await pinged(c, () => id, written));
  });
  routes.post("/:id/members", guard, async (c) => {
    const id = idParam(c, "Conversation");
    const input = await parseBody(c, addMembersInputSchema);
    const written = await record(c, (db, actor) => addMembers(db, actor, id, input.userIds));
    return c.json(await pinged(c, () => id, written));
  });
  routes.delete("/:id/members/:userId", guard, async (c) => {
    const id = idParam(c, "Conversation");
    const userId = idParam(c, "Member", "userId");
    const written = await record(c, (db, actor) => removeMember(db, actor, id, userId));
    return c.json(await pinged(c, () => id, written));
  });
  routes.get("/:id/messages", guard, async (c) => {
    const id = idParam(c, "Conversation");
    const before = queryParam(c, "before");
    if (before && !idSchema.safeParse(before).success) throw notFound("Message");
    return c.json(await record(c, (db, actor) => listMessages(db, actor, id, before)));
  });
  routes.post("/:id/messages", guard, async (c) => {
    const id = idParam(c, "Conversation");
    const input = await parseBody(c, sendMessageInputSchema);
    const written = await record(c, (db, actor) => sendMessage(db, actor, id, input));
    return c.json(await pinged(c, () => id, written), 201);
  });
  routes.patch("/:id/messages/:messageId", guard, async (c) => {
    const id = idParam(c, "Conversation");
    const messageId = idParam(c, "Message", "messageId");
    const input = await parseBody(c, editMessageInputSchema);
    const written = await record(c, (db, actor) => editMessage(db, actor, id, messageId, input.body));
    return c.json(await pinged(c, () => id, written));
  });
  routes.delete("/:id/messages/:messageId", guard, async (c) => {
    const id = idParam(c, "Conversation");
    const messageId = idParam(c, "Message", "messageId");
    const written = await record(c, (db, actor) => deleteMessage(db, actor, id, messageId));
    return c.json(await pinged(c, () => id, written));
  });
  routes.post("/:id/messages/:messageId/pin", guard, async (c) => {
    const id = idParam(c, "Conversation");
    const messageId = idParam(c, "Message", "messageId");
    const input = await parseBody(c, pinMessageInputSchema);
    const written = await record(c, (db, actor) => pinMessage(db, actor, id, messageId, input.pinned));
    return c.json(await pinged(c, () => id, written));
  });
  routes.get("/:id/messages/:messageId/readers", guard, async (c) => {
    const id = idParam(c, "Conversation");
    const messageId = idParam(c, "Message", "messageId");
    return c.json(await record(c, (db, actor) => messageReaders(db, actor, id, messageId)));
  });
  return routes;
}
