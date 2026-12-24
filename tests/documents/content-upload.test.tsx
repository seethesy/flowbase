import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { MAX_MEDIA_BYTES, type ContentAlbum } from "../../shared/content";
import { queryClient } from "../../src/app/queryClient";
import { dismissToast, ToastHost } from "../../src/components/shared/toast";
import { ContentUpload, NewAlbumForm, type PickedFiles } from "../../src/features/home/content-upload";
import { TestAuth } from "../auth-provider";

// The upload form's own rules: which files go, which are only retried, the album
// made from a folder and what happens while files are on their way. Sending a
// file has its own tests.
type Send = (file: File, album: string, watch: { onPercent?: (percent: number) => void; signal?: AbortSignal }) => Promise<unknown>;
const send = vi.hoisted(() => ({ with: (async () => ({})) as unknown }));
vi.mock("../../src/services/content", async (original) => ({
  ...(await original<typeof import("../../src/services/content")>()),
  uploadMedia: (...args: Parameters<Send>) => (send.with as Send)(...args),
}));

const folderId = "71000000-0000-4000-8000-0000000000f1";
const album = (id: string, name: string): ContentAlbum => ({
  id, kind: id === "general" ? "general" : "folder", name, eventId: null, date: null, count: 0, videoCount: 0, readyCount: 0, postedCount: 0, cover: null,
});
const albums = [album("general", "General"), album("folder:71000000-0000-4000-8000-0000000000f2", "Team")];
const photo = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const pdf = new File(["x"], "menu.pdf", { type: "application/pdf" });
const oversize = () => {
  const file = photo("huge.jpg");
  Object.defineProperty(file, "size", { value: MAX_MEDIA_BYTES + 1 });
  return file;
};
const folderNamed = (name: string) => Response.json({ id: folderId, name, createdAt: "2026-11-20T15:00:00.000Z" }, { status: 201 });
const taken = () => Response.json({ error: { code: "DUPLICATE_FOLDER", message: "An album with that name already exists.", requestId: "a0000000-0000-4000-8000-00000000000f" } }, { status: 409 });

let sent: [string, string][] = [];
let made: string[] = [];
let answer: (name: string) => Response = folderNamed;
beforeEach(() => {
  sent = [];
  made = [];
  answer = folderNamed;
  send.with = async (file: File, target: string) => { sent.push([file.name, target]); };
  dismissToast();
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input) !== "/api/photos/folders" || init?.method !== "POST") return Response.json([]);
    const { name } = JSON.parse(String(init.body)) as { name: string };
    made.push(name);
    return answer(name);
  });
});

const wrap = (form: React.ReactNode) => render(
  <QueryClientProvider client={queryClient}><TestAuth role="staff"><MemoryRouter><ToastHost />{form}</MemoryRouter></TestAuth></QueryClientProvider>,
);
function mount(picked: PickedFiles[] = [], start?: { id: string; name: string }) {
  const closed = vi.fn();
  wrap(<ContentUpload albums={albums} album="general" picked={picked} start={start} onClose={closed} onSaved={() => undefined} />);
  return closed;
}
const row = (name: string) => within(screen.getByRole("list", { name: "Files to upload" })).getByText(name).closest("li")!;

it("sends the good files, says why the others can't go, and Retry failed sends only those", async () => {
  const user = userEvent.setup();
  let broken = true;
  send.with = async (file: File, target: string) => {
    sent.push([file.name, target]);
    if (file.name === "b.jpg" && broken) throw new Error("The upload failed (500). Please retry.");
  };
  const closed = mount([{ files: [photo("a.jpg"), oversize(), pdf, photo("b.jpg")] }]);
  expect(row("huge.jpg")).toHaveTextContent("Over 200 MB");
  expect(row("menu.pdf")).toHaveTextContent("Not a photo or video");
  expect(row("a.jpg")).toHaveTextContent("Waiting");
  await user.click(screen.getByRole("button", { name: "Upload" }));
  expect(await screen.findByText("3 files couldn't be uploaded.")).toBeInTheDocument();
  expect(row("a.jpg")).toHaveTextContent("Done");
  expect(row("b.jpg")).toHaveTextContent("The upload failed (500)");
  expect(screen.getByText(/1 of 4 uploaded/)).toBeInTheDocument();
  expect(sent).toEqual([["a.jpg", "general"], ["b.jpg", "general"]]);

  broken = false;
  sent = [];
  await user.click(screen.getByRole("button", { name: "Retry failed" }));
  await waitFor(() => expect(row("b.jpg")).toHaveTextContent("Done"));
  expect(sent).toEqual([["b.jpg", "general"]]);
  expect(row("huge.jpg")).toHaveTextContent("Over 200 MB");
  expect(closed).not.toHaveBeenCalled();
});

it("makes an album named after a folder, uploads its photos and videos there and says how many files it skipped", async () => {
  const user = userEvent.setup();
  const closed = mount([{ files: [photo("a.jpg"), new File(["x"], "clip.mp4", { type: "video/mp4" }), pdf], folder: "Synthetic rehearsal" }]);
  expect(screen.getByRole("combobox", { name: "Album" })).toHaveTextContent("New album from folder: Synthetic rehearsal");
  expect(screen.getByText(/1 other file skipped/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Upload" }));
  await waitFor(() => expect(closed).toHaveBeenCalled());
  expect(made).toEqual(["Synthetic rehearsal"]);
  expect(sent).toEqual([["a.jpg", `folder:${folderId}`], ["clip.mp4", `folder:${folderId}`]]);
  expect(await screen.findByText("2 files uploaded")).toBeInTheDocument();
  expect(screen.getByText(/Synthetic rehearsal.*1 other file skipped/)).toBeInTheDocument();
});

it("uploads nothing when the folder's album name is taken", async () => {
  const user = userEvent.setup();
  answer = taken;
  mount([{ files: [photo("a.jpg")], folder: "Team" }]);
  await user.click(screen.getByRole("button", { name: "Upload" }));
  expect(await screen.findByText("An album with that name already exists.")).toBeInTheDocument();
  expect(sent).toEqual([]);
  expect(row("a.jpg")).toHaveTextContent("Waiting");
});

it("asks before closing while files upload, and stops them", async () => {
  const user = userEvent.setup();
  let signal: AbortSignal | undefined;
  send.with = (_file: File, _album: string, watch: { onPercent?: (percent: number) => void; signal?: AbortSignal }) => {
    signal = watch.signal;
    watch.onPercent?.(62);
    return new Promise(() => undefined);
  };
  const closed = mount([{ files: [photo("a.jpg")] }], { id: `folder:${folderId}`, name: "Just made" });
  // An album just made uploads its files at once, before the list has it.
  await waitFor(() => expect(row("a.jpg")).toHaveTextContent("Uploading… 62%"));
  expect(screen.getByRole("combobox", { name: "Album" })).toHaveTextContent("Just made");
  const close = () => user.click(within(screen.getByRole("dialog", { name: "Upload photos and videos" })).getByText("Close"));
  await close();
  await user.click(await screen.findByRole("button", { name: "Keep uploading" }));
  expect(closed).not.toHaveBeenCalled();
  await close();
  await user.click(await screen.findByRole("button", { name: "Stop uploading" }));
  await waitFor(() => expect(closed).toHaveBeenCalled());
  cleanup();
  expect(signal?.aborted).toBe(true);
});

it("New album refuses an empty or a taken name beside the field, whatever its capitals", async () => {
  const user = userEvent.setup();
  const done = vi.fn();
  wrap(<NewAlbumForm albums={albums} onClose={() => undefined} onCreated={done} />);
  await user.click(screen.getByRole("button", { name: "Create album" }));
  const name = screen.getByRole("textbox", { name: "Album name" });
  expect(name).toHaveAccessibleDescription("Enter a name for the album.");
  await user.type(name, "team");
  await user.click(screen.getByRole("button", { name: "Create album" }));
  expect(name).toHaveAccessibleDescription("An album with that name already exists.");
  expect(made).toEqual([]);
  await user.type(name, " dinner");
  await user.upload(screen.getByLabelText("Photos and videos"), photo("a.jpg"));
  await user.click(screen.getByRole("button", { name: "Create album" }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(made).toEqual(["team dinner"]);
  expect(done.mock.calls[0][0]).toEqual({ id: `folder:${folderId}`, name: "team dinner" });
  expect((done.mock.calls[0][1] as PickedFiles[])[0].files.map((file) => file.name)).toEqual(["a.jpg"]);
});
