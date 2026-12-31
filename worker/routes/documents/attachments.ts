import { Hono } from "hono";
import { z } from "zod";
import {
  coversQuerySchema,
  recordTypeSchema,
  uploadRequestSchema,
} from "../../../shared/attachments";
import { id as uuid } from "../../../shared/schema-primitives";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import {
  ApiError,
  idParam,
  parseBody,
  recordRunner,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  completeUpload,
  getAttachment,
  listAttachmentNames,
  listAttachments,
  listCovers,
  startUpload,
  updateAttachment,
} from "../../attachments/records";

const changeSchema = z.object({
  caption: z.string().trim().max(500).optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

// /api/attachments. The Worker issues short-lived signed Supabase
// Storage URLs and records metadata; file bytes go straight between the browser
// and storage.
export function attachmentRoutes(options: {
  withDb?: RunWithDb;
  resolveActor?: ResolveActor;
}) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));

  // The record a list of files is asked for.
  const recordOf = (c: AppContext) => {
    const recordType = recordTypeSchema.safeParse(c.req.query("recordType"));
    const recordId = uuid.safeParse(c.req.query("recordId"));
    if (!recordType.success || !recordId.success)
      throw new ApiError(400, "INVALID_REQUEST", "Invalid request.");
    return [recordType.data, recordId.data] as const;
  };
  routes.get("/", requirePermission("attachments.read"), async (c) => {
    const [recordType, recordId] = recordOf(c);
    return c.json(await record(c, (db, actor) => listAttachments(db, actor, c.env ?? {}, recordType, recordId)));
  });
  routes.get("/names", requirePermission("attachments.read"), async (c) => {
    const [recordType, recordId] = recordOf(c);
    return c.json(await record(c, (db, actor) => listAttachmentNames(db, actor, recordType, recordId)));
  });
  routes.get("/covers", requirePermission("attachments.read"), async (c) => {
    const query = coversQuerySchema.safeParse(c.req.query());
    if (!query.success) throw new ApiError(400, "INVALID_REQUEST", "Invalid request.");
    return c.json(await record(c, (db, actor) => listCovers(db, actor, c.env ?? {}, query.data.recordType, query.data.ids)));
  });
  routes.get("/:id", requirePermission("attachments.read"), async (c) => {
    const attachmentId = idParam(c, "Attachment");
    return c.json(await record(c, (db, actor) => getAttachment(db, actor, c.env ?? {}, attachmentId)));
  });
  routes.post("/", requirePermission("attachments.read"), async (c) => {
    const input = await parseBody(c, uploadRequestSchema);
    return c.json(
      await record(c, (db, actor) =>
        startUpload(db, actor, c.env ?? {}, input),
      ),
      201,
    );
  });
  routes.post(
    "/:id/complete",
    requirePermission("attachments.read"),
    async (c) => {
      const attachmentId = idParam(c, "Attachment");
      return c.json(
        await record(c, (db, actor) =>
          completeUpload(db, actor, c.env ?? {}, attachmentId),
        ),
      );
    },
  );
  routes.patch("/:id", requirePermission("attachments.read"), async (c) => {
    const attachmentId = idParam(c, "Attachment");
    const change = await parseBody(c, changeSchema);
    return c.json(
      await record(c, (db, actor) =>
        updateAttachment(db, actor, c.env ?? {}, attachmentId, change),
      ),
    );
  });
  routes.post(
    "/:id/archive",
    requirePermission("attachments.read"),
    async (c) => {
      const attachmentId = idParam(c, "Attachment");
      return c.json(
        await record(c, (db, actor) =>
          updateAttachment(db, actor, c.env ?? {}, attachmentId, {
            archived: true,
          }),
        ),
      );
    },
  );
  return routes;
}
