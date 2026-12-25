import { TestAuth } from "../auth-provider";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentsPage } from "../../src/features/documents/documents";
import { queryClient } from "../../src/app/queryClient";
import { startLiveUpdates, type ChangeTransport } from "../../src/app/liveUpdates";
import { BACKGROUND_FLOOR_MS, resetRefetchCauses } from "../../src/app/refetch-causes";
import type { DocumentRow, DocumentType } from "../../shared/documents";

// The Documents page while its files arrive in portions: the first shows at
// once, the rest by themselves. Made-up answers.
const PORTION = 60;
const file = (index: number, extra: { name?: string; docType?: DocumentType } = {}): DocumentRow => {
  const id = `f1450000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  return {
    id, name: extra.name ?? `File ${String(index).padStart(3, "0")}`, docType: extra.docType ?? "other", recordType: "document", recordId: id, group: "",
    protected: false, updatedAt: "2026-11-02T15:00:00.000Z", proposalId: null, invoiceStatus: null, madeBeo: false, url: null, urlsExpireAt: null,
    file: { id, number: 1, fileName: `file-${index}.pdf`, size: 2_000, contentType: "application/pdf", createdAt: "2026-11-01T15:00:00.000Z", uploadedBy: null, uploaderName: null },
  };
};
const files = (count: number) => Array.from({ length: count }, (_, index) => file(index + 1));

const failure = (status: number, message: string) => Response.json({ error: { code: "TEST", message, requestId: crypto.randomUUID() } }, { status });

// The server: every answer to a list request, in the order they came.
function serve(list: DocumentRow[]) {
  const server = {
    list,
    // How to answer a portion (counted from 1) in place of its rows.
    answers: new Map<number, () => Promise<Response>>(),
    asked: [] as number[],
    // Holds a portion back until the returned function is called.
    hold(portion: number, answer = () => server.portion(portion)) {
      let release = () => {};
      const waiting = new Promise<void>((resolve) => { release = resolve; });
      server.answers.set(portion, async () => { await waiting; return answer(); });
      return async () => { server.answers.delete(portion); await act(async () => release()); };
    },
    portion(portion: number) {
      const more = server.list.length > portion * PORTION;
      return Response.json(server.list.slice((portion - 1) * PORTION, portion * PORTION),
        { headers: { "X-Has-More": String(more), ...(more && { "X-Next-Cursor": String(portion + 1) }) } });
    },
  };
  vi.mocked(fetch).mockImplementation(async (input) => {
    const { pathname, searchParams } = new URL(String(input), "http://localhost");
    if (pathname === "/api/documents/made") return Response.json({ proposals: 2, beos: 1 });
    const asked = server.list.find((row) => pathname === `/api/documents/${row.id}`);
    if (asked) {
      const { id, name, docType, recordType, recordId, group, updatedAt, proposalId, invoiceStatus } = asked;
      return Response.json({ id, name, docType, recordType, recordId, group, protected: false, updatedAt, proposalId, invoiceStatus, versions: [{ ...asked.file, url: "https://files.example.test/view", downloadUrl: "https://files.example.test/download" }] });
    }
    if (pathname !== "/api/documents") return failure(404, "Not found");
    const portion = Number(searchParams.get("cursor") ?? 1);
    server.asked.push(portion);
    return (server.answers.get(portion) ?? (async () => server.portion(portion)))();
  });
  return server;
}
// Another person's change arriving through live updates.
let stopLive = () => {};
function liveUpdates() {
  let ping: Parameters<ChangeTransport>[0]["onPing"] = () => {};
  stopLive = startLiveUpdates(({ onPing, onConnected }) => { ping = onPing; onConnected(true); return () => {}; });
  return { change: () => act(() => ping(["documents"])) };
}
const Address = () => <output data-testid="address">{useLocation().pathname}</output>;
const open = (address = "/documents") => render(<TestAuth><QueryClientProvider client={queryClient}><MemoryRouter initialEntries={[address]}><DocumentsPage /><Address /></MemoryRouter></QueryClientProvider></TestAuth>);
const pager = () => document.querySelector(".pagination")!.textContent ?? "";
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const search = (value: string) => fireEvent.change(screen.getByPlaceholderText("Search files…"), { target: { value } });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetRefetchCauses();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  stopLive();
  vi.useRealTimers();
});

it("shows the first files while the next are on their way, then counts, sorts, searches and exports all of them", async () => {
  const server = serve([...files(100), file(101, { name: "Autumn menu", docType: "menu" })]);
  const release = server.hold(2);
  open();
  expect(await screen.findByText("File 001")).toBeInTheDocument();
  await waitFor(() => expect(server.asked).toEqual([1, 2]));
  expect(pager()).toContain("1–25 of 60+");
  expect(pager()).toContain("Page 1 of 3+");
  // The numbers and the export wait for the last file.
  expect(screen.getByRole("button", { name: "Menus …" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Export CSV" })).toBeDisabled();
  // Nothing found yet isn't nothing found.
  search("autumn");
  expect(screen.queryByText("File 001")).toBeNull();
  expect(screen.queryByText(/match these filters/)).toBeNull();

  await release();
  expect(await screen.findByText("Autumn menu")).toBeInTheDocument();
  expect(pager()).toContain("1–1 of 1 ");
  search("no such file");
  expect(await screen.findByText(/match these filters/)).toBeInTheDocument();
  search("");
  expect(pager()).toContain("1–25 of 101 ");
  expect(screen.getByRole("button", { name: "Menus 1" })).toBeInTheDocument();
  // 101 files, 2 proposals and 1 BEO.
  expect(screen.getByRole("button", { name: "All 104" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(screen.getAllByRole("row")[1]).toHaveTextContent("Autumn menu");
  expect(server.asked).toEqual([1, 2]);

  const saved: Blob[] = [];
  Object.assign(URL, { createObjectURL: (blob: Blob) => { saved.push(blob); return "blob:test"; }, revokeObjectURL: () => {} });
  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  await waitFor(() => expect(saved).toHaveLength(1));
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(saved[0]);
  });
  // The heading and every file.
  expect(text.trim().split("\n")).toHaveLength(102);
});

it("opens a document from an older link before its row has arrived", async () => {
  const server = serve(files(100));
  server.hold(2);
  open(`/documents?document=${file(100).id}`);
  await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent(`/documents/${file(100).id}`));
});

it("keeps the files when a later portion fails, and asks again only for Load More", async () => {
  const server = serve(files(150));
  server.answers.set(2, async () => failure(500, "The server is busy."));
  open();
  expect(await screen.findByText(/The server is busy\./)).toBeInTheDocument();
  await wait(60_000);
  expect(server.asked).toEqual([1, 2]);
  expect(screen.getByText("File 001")).toBeInTheDocument();
  expect(pager()).toContain("of 60+");
  search("no such file");
  expect(screen.queryByText(/match these filters/)).toBeNull();
  search("");

  server.answers.delete(2);
  fireEvent.click(screen.getByRole("button", { name: "Load More" }));
  await waitFor(() => expect(pager()).toContain("of 150 "));
  expect(server.asked).toEqual([1, 2, 2, 3]);
  expect(screen.queryByText(/The server is busy\./)).toBeNull();
  expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
});

it("carries on after a failed portion once the list loads again", async () => {
  const live = liveUpdates();
  const server = serve(files(150));
  server.answers.set(2, async () => failure(500, "The server is busy."));
  open();
  expect(await screen.findByText(/The server is busy\./)).toBeInTheDocument();
  server.answers.delete(2);
  live.change();
  await wait(1_000);
  await waitFor(() => expect(pager()).toContain("of 150 "));
  expect(server.asked).toEqual([1, 2, 1, 2, 3]);
});

it("clears the files when a later portion is refused", async () => {
  const server = serve(files(150));
  const release = server.hold(2, () => failure(403, "You no longer have access."));
  open();
  expect(await screen.findByText("File 001")).toBeInTheDocument();
  await release();
  expect(await screen.findByText(/You no longer have access\./)).toBeInTheDocument();
  expect(screen.queryByText("File 001")).toBeNull();
  await wait(60_000);
  expect(server.asked).toEqual([1, 2]);
});

it("shows what someone changed while the files were arriving", async () => {
  const live = liveUpdates();
  const server = serve(files(100));
  const release = server.hold(2);
  open();
  expect(await screen.findByText("File 001")).toBeInTheDocument();
  server.list = server.list.map((row, index) => (index === 0 ? { ...row, name: "Renamed first" } : row));
  live.change();
  await wait(1_000);
  expect(await screen.findByText("Renamed first")).toBeInTheDocument();
  // Five seconds later, too soon for another fetch in the background.
  await wait(5_000);
  server.list = server.list.map((row, index) => (index === 1 ? { ...row, name: "Renamed second" } : row));
  live.change();
  await wait(1_000);
  expect(screen.queryByText("Renamed second")).toBeNull();

  await release();
  expect(await screen.findByText("Renamed second")).toBeInTheDocument();
  expect(screen.getByText("Renamed first")).toBeInTheDocument();
  expect(pager()).toContain("of 100 ");
  // Caught up: nothing more is fetched while nothing changes.
  const { length } = server.asked;
  await wait(BACKGROUND_FLOOR_MS * 3);
  expect(server.asked).toHaveLength(length);
});

it("leaves the person on their page of the table while files arrive; a type button or a search goes to page 1", async () => {
  const server = serve(files(100));
  const release = server.hold(2);
  open();
  expect(await screen.findByText("File 001")).toBeInTheDocument();
  const second = () => fireEvent.click(screen.getByRole("button", { name: "Next Page" }));
  second();
  expect(pager()).toContain("Page 2 of 3+");
  await release();
  await waitFor(() => expect(pager()).toContain("Page 2 of 4"));
  fireEvent.click(screen.getByRole("button", { name: "Other 100" }));
  expect(pager()).toContain("Page 1 of 4");
  second();
  search("file");
  expect(pager()).toContain("Page 1 of 4");
});
