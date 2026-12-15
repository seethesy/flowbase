import { afterEach, expect, it, vi } from "vitest";
import { STORAGE_UNREACHABLE, StorageUnreachableError } from "../../src/services/attachments";
import { uploadProposalVersion } from "../../src/services/proposals";
import { DOCX_TYPE } from "../../shared/proposals";

// Proposal version uploads: the same storage PUT and failure handling
// as Documents.
const proposalId = "00000000-0000-4000-8000-0000000000b1";
const versionId = "00000000-0000-4000-8000-0000000000b2";
const storage = "https://project.storage.supabase.co/storage/v1/s3/files/proposal";
const ticket = {
  versionId,
  uploads: [
    { name: "docx", url: `${storage}/proposal.docx?X-Amz-Signature=s`, headers: { "Content-Type": DOCX_TYPE } },
    { name: "pdf", url: `${storage}/proposal.pdf?X-Amz-Signature=s`, headers: { "Content-Type": "application/pdf" } },
  ],
  expiresAt: "2026-11-30T12:05:00.000Z",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const files = () => [
  new File(["PK synthetic"], "Synthetic proposal.docx", { type: DOCX_TYPE }),
  new File(["%PDF-1.4"], "Synthetic proposal.pdf", { type: "application/pdf" }),
];

afterEach(() => vi.unstubAllGlobals());

function stub(storageAnswer: () => Response) {
  const calls: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url.replace(/\?.*/, "").replace(/^https?:\/\/[^/]+/, "")}`);
    if (url.startsWith(storage)) return storageAnswer();
    if (url.endsWith(`/api/proposals/${proposalId}/versions`)) return json(ticket, 201);
    if (url.endsWith(`/versions/${versionId}/cancel`)) return json({ id: versionId, cancelled: true });
    return json({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
  });
  vi.stubGlobal("fetch", fetch);
  return { calls, fetch };
}

it("a network or CORS failure shows the storage message and removes the pending version", async () => {
  const { calls } = stub(() => { throw new TypeError("Failed to fetch"); });
  const error = await uploadProposalVersion(proposalId, files()).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(StorageUnreachableError);
  expect((error as Error).message).toBe(STORAGE_UNREACHABLE);
  expect(calls).toEqual([
    `POST /api/proposals/${proposalId}/versions`,
    "PUT /storage/v1/s3/files/proposal/proposal.docx",
    `POST /api/proposals/${proposalId}/versions/${versionId}/cancel`,
  ]);
});

it("PUTs each file with only Content-Type and no credentials, like Documents", async () => {
  const { fetch } = stub(() => new Response(null, { status: 200 }));
  await uploadProposalVersion(proposalId, files()).catch(() => undefined);
  const puts = fetch.mock.calls.filter(([, init]) => init?.method === "PUT") as unknown as [string, RequestInit][];
  expect(puts).toHaveLength(2);
  for (const [, init] of puts) {
    expect(Object.keys(init.headers as Record<string, string>).map((name) => name.toLowerCase())).toEqual(["content-type"]);
    expect(init.credentials).toBe("omit");
  }
});
