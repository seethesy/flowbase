import { Hono } from "hono";
import { proposalRequestInputSchema, staffCreateSchema, staffUpdateSchema } from "../../../shared/staff";
import { requestProposalBio } from "../../records/staff/proposal-bio";
import { completedTasksOf } from "../../records/staff/completed-tasks";
import { setStaffSkills } from "../../records/staff/skills";
import { staffSkillsInputSchema } from "../../../shared/skills";
import {
  isStoredPicture,
  MAX_PICTURE_BYTES,
  pictureMessages,
  pictureType,
  STORED_PICTURE_TYPE,
} from "../../../shared/picture-file";
import { assertMaySetPicture, pictureOwner, readPicture, removePicture, setPicture } from "../../records/staff/profile-pictures";
import { requirePermission } from "../../auth";
import {
  fail,
  idParam,
  parseBody,
  recordRunner,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  createStaffMember,
  getStaffMember,
  listStaff,
  updateStaffMember,
} from "../../records/staff/staff";

const PICTURE_CACHE = "private, no-cache";

// Staff directory, mounted at /api/staff. The record module limits which
// fields a non-Admin may change (their own phone number and SMS consent).
export function staffRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  // `?scheduled=true`, for the directory: with the positions each person is scheduled for.
  routes.get("/", requirePermission("staff.read"), async (c) =>
    c.json(await record(c, (db, actor) => c.req.query("scheduled") === "true" ? listStaff(db, actor, { scheduled: true }) : listStaff(db, actor))),
  );
  // A staff member without a Flowbase account: Admin only.
  routes.post("/", requirePermission("users.manage"), async (c) => {
    const input = await parseBody(c, staffCreateSchema);
    return c.json(await record(c, (db, actor) => createStaffMember(db, actor, input)), 201);
  });
  // A profile picture's file, for anyone signed in. Its id is random and
  // changes with the picture; the browser asks again each time (a removed
  // picture stops loading) and an unchanged one answers 304 without its bytes.
  routes.get("/pictures/:pictureId", requirePermission("auth.read"), async (c) => {
    const pictureId = idParam(c, "Picture", "pictureId");
    const etag = `"${pictureId}"`;
    if (c.req.header("If-None-Match") === etag) {
      await record(c, (db) => pictureOwner(db, pictureId));
      return c.body(null, 304, { ETag: etag, "Cache-Control": PICTURE_CACHE });
    }
    const bytes = await record(c, (db) => readPicture(db, c.env, pictureId));
    return c.body(bytes, 200, { "Content-Type": STORED_PICTURE_TYPE, ETag: etag, "Cache-Control": PICTURE_CACHE });
  });
  // The person's own picture, already cropped: the body is the file itself,
  // judged by its bytes and not by the type it is sent with.
  routes.put("/:id/picture", requirePermission("auth.read"), async (c) => {
    const id = idParam(c, "Staff member");
    assertMaySetPicture(c.get("actor"), id);
    if (Number(c.req.header("Content-Length")) > MAX_PICTURE_BYTES)
      return fail(c, 413, "PICTURE_TOO_LARGE", pictureMessages.tooLarge);
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength > MAX_PICTURE_BYTES) return fail(c, 413, "PICTURE_TOO_LARGE", pictureMessages.tooLarge);
    const picture = new Uint8Array(bytes);
    if (!pictureType(picture)) return fail(c, 415, "NOT_A_PICTURE", pictureMessages.notAPicture);
    if (!isStoredPicture(picture)) return fail(c, 400, "PICTURE_NOT_CROPPED", pictureMessages.notCropped);
    return c.json(await record(c, (db, actor) => setPicture(db, actor, c.env, id, bytes)));
  });
  routes.delete("/:id/picture", requirePermission("auth.read"), async (c) => {
    const id = idParam(c, "Staff member");
    return c.json(await record(c, (db, actor) => removePicture(db, actor, c.env, id)));
  });
  routes.get("/:id", requirePermission("staff.read"), async (c) => {
    const id = idParam(c, "Staff member");
    return c.json(await record(c, (db, actor) => getStaffMember(db, actor, id)));
  });
  // The tasks they finished: their own, or anyone's with tasks.completed.read.
  routes.get("/:id/completed-tasks", requirePermission("staff.read"), async (c) => {
    const id = idParam(c, "Staff member");
    return c.json(await record(c, (db, actor) => completedTasksOf(db, actor, id)));
  });
  // A person's own proposal title and bio, for Admin approval.
  routes.post("/:id/proposal-request", requirePermission("staff.update_self"), async (c) => {
    const id = idParam(c, "Staff member");
    const input = await parseBody(c, proposalRequestInputSchema);
    return c.json(await record(c, (db, actor) => requestProposalBio(db, actor, id, input)));
  });
  // The person's whole set of skills (staff.skills.write).
  routes.put("/:id/skills", requirePermission("staff.read"), async (c) => {
    const id = idParam(c, "Staff member");
    const input = await parseBody(c, staffSkillsInputSchema);
    return c.json(await record(c, (db, actor) => setStaffSkills(db, actor, id, input)));
  });
  routes.patch("/:id", requirePermission("staff.update_self"), async (c) => {
    const id = idParam(c, "Staff member");
    const input = await parseBody(c, staffUpdateSchema);
    return c.json(
      await record(c, (db, actor) => updateStaffMember(db, actor, id, input)),
    );
  });
  return routes;
}
