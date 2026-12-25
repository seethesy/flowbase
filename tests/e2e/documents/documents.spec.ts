import { test, expect } from "../auth-fixture";
import { randomUUID } from "node:crypto";
import { answerDialog } from "../dialog";
import { listRow, nothingMade } from "./list-row";

// A valid one-page PDF (the document page draws every page).
const onePagePdf = (() => {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << >> >>",
    "<< /Length 27 >>\nstream\n0 0 1 rg 20 20 160 160 re f\nendstream",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => { offsets.push(body.length); body += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body, "latin1");
})();

test("the Documents library shows types, filters and an upload form", async ({ page }) => {
  await page.goto("/#/documents");
  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
  await expect(page.getByRole("button", { name: /All \d+/ })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Linked to" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Uploaded By" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Updated" })).toBeVisible();
  // Upload creates, so it still opens its panel.
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("PDF, Word, Excel, JPG, PNG or HEIC. Maximum 25 MB.")).toBeVisible();
  await expect(drawer.getByRole("combobox", { name: "Type" })).toBeVisible();
});

test("uploads a document, opens its page from the list, deletes and restores it", async ({ page }) => {
  const documents: { id: string; name: string; docType: string; recordType: string; recordId: string;
    protected: boolean; updatedAt: string; versions: { id: string; number: number; fileName: string;
      size: number; contentType: string; url: string; downloadUrl: string; createdAt: string; uploadedBy: string | null; uploaderName: string | null }[] }[] = [];
  const pending = new Map<string, { id: string; name: string; docType: string; fileName: string; size: number }>();
  const archived = new Map<string, typeof documents[number]>();
  const now = new Date().toISOString();
  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  await page.route("**/storage-mock/**", (route) => route.fulfill({ status: 200, body: onePagePdf, contentType: "application/pdf" }));
  await page.route("**/api/documents**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , id, action] = url.pathname.split("/");
    if (request.method() === "GET" && !id) return route.fulfill({ json: documents.map((document) => listRow(document)) });
    if (request.method() === "GET" && id === "made") return route.fulfill({ json: nothingMade });
    if (request.method() === "GET" && id && !action) {
      const document = documents.find((entry) => entry.id === id);
      return document ? route.fulfill({ json: document }) : route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Document not found." } } });
    }
    if (request.method() === "POST" && !id) {
      const input = request.postDataJSON() as { name: string; docType: string; fileName: string; size: number };
      const uploadId = randomUUID();
      pending.set(uploadId, { id: randomUUID(), ...input });
      return route.fulfill({ status: 201, json: { id: uploadId, url: `${url.origin}/storage-mock/file.pdf`, headers: { "Content-Type": "application/pdf" } } });
    }
    if (action === "complete") {
      const upload = pending.get(id)!;
      const document = { id: upload.id, name: upload.name, docType: upload.docType,
        recordType: "document", recordId: upload.id, protected: false, updatedAt: now,
        versions: [{ id, number: 1, fileName: upload.fileName, size: upload.size,
          contentType: "application/pdf", url: `${url.origin}/storage-mock/file.pdf`, downloadUrl: `${url.origin}/storage-mock/file.pdf?download`, createdAt: now,
          uploadedBy: null, uploaderName: null }] };
      documents.push(document);
      return route.fulfill({ json: document });
    }
    if (request.method() === "PATCH" && id) {
      const document = documents.find((entry) => entry.id === id)!;
      Object.assign(document, request.postDataJSON());
      return route.fulfill({ json: document });
    }
    if (action === "archive" || action === "restore") {
      const document = action === "archive" ? documents.find((entry) => entry.id === id)! : archived.get(id)!;
      if (action === "archive") { documents.splice(documents.indexOf(document), 1); archived.set(id, document); }
      else { documents.push(document); archived.delete(id); }
      return route.fulfill({ json: { id, restored: action === "restore" } });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Not found" } } });
  });
  await page.goto("/#/documents");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.locator('input[type="file"]').setInputFiles({ name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
  await drawer.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page.getByRole("row", { name: /synthetic.pdf/ })).toBeVisible();
  const uploadedRow = page.locator("tbody tr").first();
  await uploadedRow.getByRole("button", { name: "synthetic.pdf" }).click();
  await uploadedRow.getByRole("textbox").fill("Synthetic contract");
  await uploadedRow.getByRole("textbox").press("Enter");
  await expect(page.getByRole("row", { name: /Synthetic contract/ })).toBeVisible();
  // The hint is the table's info tip, its text shown on hover.
  await page.getByRole("button", { name: "About This Table" }).first().hover();
  await expect(page.getByText("Click opens the page · Ctrl or middle-click opens it in a new tab")).toBeVisible();
  await page.mouse.move(0, 0);
  const id = documents[0].id;
  // Ctrl-click opens the document's page in a new tab, leaving the list.
  const opened = page.context().waitForEvent("page");
  await page.getByRole("row", { name: /Synthetic contract/ }).getByRole("cell").nth(2).click({ modifiers: ["ControlOrMeta"] });
  const tab = await opened;
  await expect(tab).toHaveURL(new RegExp(`#/documents/${id}$`));
  await tab.close();
  await expect(page).toHaveURL(/#\/documents$/);
  // A plain cell (File) opens the document's own page with the
  // whole PDF (no preview panel); a reload keeps it and Back returns to Documents.
  await page.getByRole("row", { name: /Synthetic contract/ }).getByRole("cell").nth(2).click();
  await expect(page).toHaveURL(new RegExp(`#/documents/${id}$`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The page draws the PDF itself: nothing downloads.
  downloads = 0;
  await expect(page.getByRole("heading", { name: "synthetic.pdf" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Page 1 of 1" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("img", { name: "Page 1 of 1" })).toBeVisible();
  // Download, Upload new version and Delete; earlier versions in History.
  await expect(page.getByRole("link", { name: "Download", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload New Version" })).toBeVisible();
  await page.getByText(/History \(1 Versions\)/).click();
  await expect(page.getByText("Version 1: synthetic.pdf")).toBeVisible();
  await page.locator(".back-link").click();
  await expect(page).toHaveURL(/#\/documents$/);
  // Delete from the page returns to Documents with its Undo.
  await page.goto(`/#/documents/${id}`);
  await page.getByRole("button", { name: "Delete" }).click();
  await answerDialog(page, "Delete");
  await expect(page).toHaveURL(/#\/documents\?deleted=/);
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  // Opening the document page never downloaded anything.
  expect(downloads).toBe(0);
});

// A Proposal document opens its proposal page.
test("opens a proposal document on its proposal page", async ({ page }) => {
  const proposalId = randomUUID();
  const now = new Date().toISOString();
  const document = { id: proposalId, name: "Gala proposal", docType: "proposal", recordType: "event", recordId: randomUUID(),
    protected: false, updatedAt: now, proposalId, versions: [{ id: randomUUID(), number: 1, fileName: "Gala.pdf", size: 10,
      contentType: "application/pdf", url: null, downloadUrl: null, createdAt: now, uploadedBy: null, uploaderName: null }] };
  await page.route("**/api/documents**", (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({ json: pathname.endsWith("/documents") ? [listRow(document)] : pathname.endsWith("/made") ? nothingMade : document });
  });
  await page.goto("/#/documents");
  // The row opens it straight away, and its link points there.
  const row = page.getByRole("row", { name: /Gala proposal/ });
  await row.getByRole("cell").nth(2).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}$`));
  // The document page's address forwards there too.
  await page.goto(`/#/documents/${proposalId}`);
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}$`));
});

test("an upload that can't reach storage shows why and leaves no document", async ({ page }) => {
  const cancelled: string[] = [];
  const uploadId = randomUUID();
  // The browser's "Failed to fetch": a missing CORS rule or no network.
  await page.route("**/storage-mock/**", (route) => route.abort("failed"));
  await page.route("**/api/documents**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , id, action] = url.pathname.split("/");
    if (request.method() === "GET" && !id) return route.fulfill({ json: [] });
    if (request.method() === "GET" && id === "made") return route.fulfill({ json: nothingMade });
    if (request.method() === "POST" && !id)
      return route.fulfill({ status: 201, json: { id: uploadId, url: `${url.origin}/storage-mock/file.pdf`, headers: { "Content-Type": "application/pdf" } } });
    if (action === "cancel") {
      cancelled.push(id);
      return route.fulfill({ json: { id, cancelled: true } });
    }
    return route.fulfill({ status: 404, json: { error: { code: "NOT_FOUND", message: "Not found" } } });
  });
  await page.goto("/#/documents");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.locator('input[type="file"]').setInputFiles({ name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
  await drawer.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(drawer.getByRole("alert")).toHaveText("The file couldn't reach storage. Try again, or ask an Admin to check file storage settings.");
  expect(cancelled).toEqual([uploadId]);
  await expect(page.getByRole("row", { name: /synthetic.pdf/ })).toHaveCount(0);
  // The drawer stays open with the file, so the user can retry.
  await expect(drawer.getByRole("button", { name: "Upload", exact: true })).toBeEnabled();
});
