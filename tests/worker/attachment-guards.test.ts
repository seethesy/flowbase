// @vitest-environment node
import { afterEach, expect, it } from "vitest";
import type { Actor } from "../../shared/access";
import { defaultMatrix, setPolicyMatrix, type Matrix } from "../../shared/role-permissions";
import { createApp } from "../../worker/app";
import { completeUpload, requireParent } from "../../worker/attachments/records";
import { fakeDb } from "./fake-db";

const admin: Actor = { userId: "31700000-0000-4000-8000-000000000001", role: "admin" };
const staff: Actor = { userId: "31700000-0000-4000-8000-000000000002", role: "staff" };
const recordId = "31700000-0000-4000-8000-000000000003";
const storageEnv = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
};
const withLevels = (levels: Partial<Matrix["staff"]>): Matrix => ({ ...defaultMatrix, staff: { ...defaultMatrix.staff, ...levels } });
const upload = (status: "pending" | "ready") => ({
  id: recordId,
  recordType: "venue",
  recordId,
  group: "",
  status,
  createdBy: admin.userId,
  variants: [{ name: "original", key: `venue/${recordId}/${recordId}/original.pdf`, contentType: "application/pdf", size: 500 }],
});

afterEach(() => setPolicyMatrix(null));

it("lets a role with Vendors write but no Inventory write change a vendor's files", async () => {
  const { db } = fakeDb({ vendors: [{ id: recordId }] });
  setPolicyMatrix(withLevels({ vendors: "write", inventory_bar: "none", documents: "write" }));
  await expect(requireParent(db, staff, "vendor", recordId, true)).resolves.toBeUndefined();
  setPolicyMatrix(withLevels({ vendors: "read", inventory_bar: "write", documents: "write" }));
  await expect(requireParent(db, staff, "vendor", recordId, true)).rejects.toMatchObject({ status: 403 });
});

it("refuses to complete an upload that is already ready, writing nothing", async () => {
  const fake = fakeDb({ attachments: [upload("ready")], venues: [{ id: recordId }] });
  const files = { head: async () => ({ size: 500 }) };
  await expect(completeUpload(fake.db, admin, { FILES: files } as never, recordId)).rejects.toMatchObject({
    status: 409,
    code: "ALREADY_COMPLETE",
  });
  expect(fake.statements.some((row) => row.kind === "update")).toBe(false);
});

it("completes nothing without file storage to check the upload against", async () => {
  const fake = fakeDb({ attachments: [upload("pending")], venues: [{ id: recordId }] });
  await expect(completeUpload(fake.db, admin, {}, recordId)).rejects.toMatchObject({
    status: 503,
    code: "STORAGE_NOT_CONFIGURED",
  });
  expect(fake.statements.some((row) => row.kind === "update")).toBe(false);
});

it("names a document's stored object after its checked type, never its file name", async () => {
  const fake = fakeDb();
  const app = createApp({ withDb: fake.withDb, resolveActor: async () => admin });
  const response = await app.request(
    "/api/documents",
    {
      method: "POST",
      body: JSON.stringify({ name: "Scan", docType: "other", recordType: "document", fileName: "scan.php", contentType: "application/pdf", size: 500 }),
      headers: { "Content-Type": "application/json" },
    },
    storageEnv,
  );
  expect(response.status).toBe(201);
  const [stored] = fake.writes.filter((write) => write.table === "attachments") as { values: { variants: { key: string }[] } }[];
  expect(stored.values.variants[0].key).toMatch(/\/original\.pdf$/);
  expect(new URL(((await response.json()) as { url: string }).url).pathname).toMatch(/\/original\.pdf$/);
});
