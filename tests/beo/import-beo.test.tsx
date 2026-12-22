import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { FlowEvent } from "../../shared/core-records";
import { queryClient } from "../../src/app/queryClient";
import { restoreRecords } from "../../src/app/live-edit/restore";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { dismissToast, ToastHost } from "../../src/components/shared/toast";
import { ImportBeoDrawer } from "../../src/features/beo/import-beo";
import { TestAuth } from "../auth-provider";
import { BEO_IDS, beoView } from "../fixtures/beo/beo-view";

// The file's text; how it is read has its own tests.
vi.mock("../../src/features/beo/beo-import-read", () => ({
  readBeoFile: async () => [{ kind: "paragraph", text: "Client: Testwood Family" }],
}));

const stored = vi.hoisted(() => ({ fails: false }));
vi.mock("../../src/services/documents", async (original) => ({
  ...(await original<typeof import("../../src/services/documents")>()),
  uploadDocument: async () => { if (stored.fails) throw new Error("No room."); },
}));

// Importing for an event that already has a BEO: it says so, asks to replace it,
// and says where the former one went.
const event = { id: BEO_IDS.event, title: "Sample Harbor Reunion" } as FlowEvent;
const imported = "b0000000-0000-4000-8000-000000000499";
const warning = "This event already has a BEO. Importing replaces it. The current one moves to Deleted records.";
const refusal = () => Response.json({ error: { code: "BEO_EXISTS", message: "This event already has a BEO.", requestId: "a0000000-0000-4000-8000-00000000000f" }, current: { id: BEO_IDS.beo, name: "BEO: Sample Harbor Reunion" } }, { status: 409 });

const saved = () => Response.json({ eventId: BEO_IDS.event, beoId: imported, replaced: sent.at(-1)?.replace ? { id: BEO_IDS.beo, name: "BEO: Sample Harbor Reunion" } : null });

let sent: Record<string, unknown>[] = [];
beforeEach(() => { sent = []; stored.fails = false; queryClient.clear(); dismissToast(); });

function mount({ exists, role = "admin", answer = saved }: { exists: boolean; role?: Role; answer?: () => Response }) {
  const closed = vi.fn();
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `/api/events/${BEO_IDS.event}/beo`) return Response.json(beoView({ exists, id: exists ? BEO_IDS.beo : null }));
    if (path === "/api/beos/import") {
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return answer();
    }
    return Response.json([]);
  });
  const Drawer = ({ onClose }: { onClose: () => void }) => {
    const [open, setOpen] = useState(true);
    return open && <ImportBeoDrawer event={event} onClose={() => { setOpen(false); onClose(); }} />;
  };
  const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
  render(
    <QueryClientProvider client={queryClient}><TestAuth role={role}><MemoryRouter>
      <Where /><ToastHost />
      <Drawer onClose={closed} />
    </MemoryRouter></TestAuth></QueryClientProvider>,
  );
  return { closed };
}

async function review(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(await screen.findByLabelText("BEO file"), new File(["x"], "beo.docx"));
  await user.click(screen.getByRole("button", { name: "Read file" }));
  return screen.findByRole("dialog", { name: "Review the import" });
}

it("warns that the event's BEO is replaced, and Cancel changes nothing", async () => {
  const user = userEvent.setup();
  const { closed } = mount({ exists: true });
  expect(await screen.findByText(warning)).toBeInTheDocument();
  const drawer = await review(user);
  expect(within(drawer).getByText(warning)).toBeInTheDocument();
  expect(within(drawer).queryByRole("button", { name: "Import BEO" })).not.toBeInTheDocument();
  expect(within(drawer).getByRole("button", { name: "Replace BEO" })).toBeInTheDocument();
  await user.click(within(drawer).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(closed).toHaveBeenCalled());
  expect(sent).toEqual([]);
});

it("replaces it, and links an Admin to Deleted records", async () => {
  const user = userEvent.setup();
  mount({ exists: true });
  await screen.findByText(warning);
  await user.click(within(await review(user)).getByRole("button", { name: "Replace BEO" }));
  await waitFor(() => expect(sent).toEqual([expect.objectContaining({ eventId: BEO_IDS.event, replace: true })]));
  const toast = await screen.findByText("BEO replaced");
  expect(toast.closest(".app-toast")).toHaveTextContent("The former one moved to Deleted records.");
  expect(screen.getByRole("link", { name: "Deleted records" })).toHaveAttribute("href", "/settings?view=history");
});

it("says the same in the drawer when the file itself couldn't be stored", async () => {
  const user = userEvent.setup();
  stored.fails = true;
  mount({ exists: true });
  await screen.findByText(warning);
  await user.click(within(await review(user)).getByRole("button", { name: "Replace BEO" }));
  expect(await screen.findByText(/the file wasn't stored in Documents/)).toBeInTheDocument();
  expect(screen.getByText(/The former one moved to Deleted records\./)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Deleted records" })).toHaveAttribute("href", "/settings?view=history");
});

it("gives a salesperson the message without the link", async () => {
  const user = userEvent.setup();
  mount({ exists: true, role: "salesperson" });
  await screen.findByText(warning);
  await user.click(within(await review(user)).getByRole("button", { name: "Replace BEO" }));
  expect(await screen.findByText("BEO replaced")).toBeInTheDocument();
  expect(screen.getByTestId("where")).toHaveTextContent(`/events/${BEO_IDS.event}/beo/${imported}`);
  expect(screen.queryByRole("link", { name: "Deleted records" })).not.toBeInTheDocument();
});

it("imports straight away for an event without one, and asks once one was made meanwhile", async () => {
  const user = userEvent.setup();
  let made = true;
  mount({ exists: false, answer: () => (made ? refusal() : saved()) });
  const drawer = await review(user);
  expect(screen.queryByText(warning)).not.toBeInTheDocument();
  await user.click(within(drawer).getByRole("button", { name: "Import BEO" }));
  expect(await within(drawer).findByText(warning)).toBeInTheDocument();
  expect(screen.queryByText("BEO replaced")).not.toBeInTheDocument();
  made = false;
  await user.click(within(drawer).getByRole("button", { name: "Replace BEO" }));
  await waitFor(() => expect(sent.map((body) => body.replace)).toEqual([false, true]));
});

it("restoring a BEO over the event's current one asks to swap them first", async () => {
  const user = userEvent.setup();
  const asked: Record<string, unknown>[] = [];
  vi.mocked(fetch).mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    asked.push(body);
    return body.swap ? Response.json({ restored: [BEO_IDS.beo] }) : refusal();
  });
  render(<ConfirmHost />);
  const kept = restoreRecords("beo", [BEO_IDS.beo]);
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(await kept).toBe(false);
  expect(asked).toEqual([{ ids: [BEO_IDS.beo] }]);
  const swapped = restoreRecords("beo", [BEO_IDS.beo]);
  await user.click(await screen.findByRole("button", { name: "Swap BEOs" }));
  expect(await swapped).toBe(true);
  expect(asked.slice(1)).toEqual([{ ids: [BEO_IDS.beo] }, { ids: [BEO_IDS.beo], swap: true }]);
});
