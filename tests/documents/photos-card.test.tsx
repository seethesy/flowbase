import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { Photo } from "../../shared/photos";
import { queryClient } from "../../src/app/queryClient";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { PhotosCard } from "../../src/features/documents/photos-card";
import { uploadPhoto } from "../../src/services/photos";
import { TestAuth } from "../auth-provider";

vi.mock("../../src/services/photos", async (original) => ({ ...(await original<object>()), uploadPhoto: vi.fn() }));

// The Photos card of Inventory and Bar Inventory against an API that keeps each
// gallery's photos, newest first.
const photo = (n: number, area: "inventory" | "bar"): Photo => {
  const id = `71000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  return {
    id, attachmentId: id, title: `Shelf ${n}`, label: `Shelf ${n}`, fileName: `shelf-${n}.jpg`, recordType: "document", recordId: id, area,
    folderId: null, eventId: null, eventTitle: null, tags: [], date: "2026-11-20", uploadedBy: null, uploaderName: "Avery Example", createdAt: "2026-11-20T15:00:00.000Z",
    urls: { thumb: `https://files.example/${n}/thumb.jpg`, display: `https://files.example/${n}/display.jpg` }, urlsExpireAt: new Date(Date.now() + 5 * 60_000).toISOString(), markedUpAt: null,
  };
};
let galleries: Record<string, Photo[]>;
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  galleries = { inventory: Array.from({ length: 18 }, (_, index) => photo(18 - index, "inventory")), bar: [] };
  vi.mocked(fetch).mockImplementation(async (input) => {
    const area = new URL(String(input), "https://app.example").searchParams.get("area") ?? "";
    const rows = galleries[area] ?? [];
    return Response.json(rows, { headers: { "X-Has-More": "false", "X-Total-Count": String(rows.length) } });
  });
});
const card = (area: "inventory" | "bar", { role, at = "/inventory" }: { role?: Role; at?: string } = {}) =>
  render(<MemoryRouter initialEntries={[at]}><TestAuth role={role}><PhotosCard area={area} /><ConfirmHost /></TestAuth></MemoryRouter>);
const heading = () => screen.getByRole("heading", { name: /^Photos/ });
const newest = () => screen.findByRole("list", { name: "Newest Photos" });
const showAll = () => screen.findByRole("button", { name: "Show All" });
const grid = () => screen.queryByRole("list", { name: "Photos" });

describe("the closed Photos card", () => {
  it("shows the count, the newest photos that fit and how many more there are", async () => {
    card("inventory");
    expect(heading()).toHaveTextContent(/^Photos$/);
    const strip = await newest();
    expect(heading()).toHaveTextContent("Photos · 18");
    expect(within(strip).getAllByRole("button").map((button) => button.textContent || button.getAttribute("aria-label")))
      .toEqual([18, 17, 16, 15, 14, 13, 12].map((n) => `Open Shelf ${n}`).concat("+11 more"));
    expect(grid()).toBeNull();
  });

  it("keeps the row of thumbnails while they load", () => {
    const { container } = card("inventory");
    expect(container.querySelectorAll(".photos-card__strip[aria-busy] .photos-card__place")).toHaveLength(8);
  });

  it("says what to do with an empty gallery, and to a reader that it has none", async () => {
    const { unmount } = card("bar");
    expect(await screen.findByText("No photos yet. Add photos of shelves, storage and counts.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Photos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show All" })).toBeNull();
    unmount();
    card("bar", { role: "staff" });
    expect(await screen.findByText("No photos yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Photos" })).toBeNull();
  });
});

describe("Show All", () => {
  it("opens the gallery in place and is remembered for the person and the page", async () => {
    const user = userEvent.setup();
    const { unmount } = card("inventory");
    await user.click(await showAll());
    expect(within(grid()!).getAllByRole("listitem")).toHaveLength(18);
    unmount();
    queryClient.clear();
    galleries.bar = [photo(40, "bar")];
    const again = card("inventory");
    await waitFor(() => expect(grid()).not.toBeNull());
    await user.click(screen.getByRole("button", { name: "Show Less" }));
    expect(grid()).toBeNull();
    again.unmount();
    card("bar");
    await showAll();
    expect(grid()).toBeNull();
  });

  it("is what the count of the others does too", async () => {
    card("inventory");
    await userEvent.click(await screen.findByRole("button", { name: "+11 more" }));
    expect(grid()).not.toBeNull();
  });

  it("is open at an address that ends in #photos, until the person closes it", async () => {
    card("inventory", { at: "/inventory?low=1#photos" });
    await waitFor(() => expect(grid()).not.toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Show Less" }));
    expect(grid()).toBeNull();
  });
});

describe("Add Photos", () => {
  const picture = (name: string, type = "image/png") => new File(["x"], name, { type });

  it("adds several at once to this gallery, and says what is wrong with each that fails", async () => {
    card("bar");
    await screen.findByText(/^No photos yet/);
    vi.mocked(uploadPhoto).mockImplementation(async (file) => {
      if (file.name === "broken.png") throw new Error("This photo couldn't be read.");
      galleries.bar = [photo(galleries.bar.length + 1, "bar"), ...galleries.bar];
      return {} as Awaited<ReturnType<typeof uploadPhoto>>;
    });
    await userEvent.upload(screen.getByLabelText("Photos to Add"), [picture("one.png"), picture("broken.png"), picture("two.png")]);
    await waitFor(() => expect(heading()).toHaveTextContent("Photos · 2"));
    expect(vi.mocked(uploadPhoto).mock.calls.map(([file, target]) => [file.name, target.area])).toEqual([["one.png", "bar"], ["broken.png", "bar"], ["two.png", "bar"]]);
    const failed = within(screen.getByRole("list", { name: "Photos Being Added" })).getByRole("listitem");
    expect(failed).toHaveTextContent("broken.pngThis photo couldn't be read.");
    await userEvent.click(within(failed).getByRole("button", { name: "Dismiss broken.png" }));
    expect(screen.queryByRole("list", { name: "Photos Being Added" })).toBeNull();
  });

  it("takes photos dropped anywhere on the card, and nothing but photos", async () => {
    vi.mocked(uploadPhoto).mockClear().mockResolvedValue({} as Awaited<ReturnType<typeof uploadPhoto>>);
    const { container } = card("inventory");
    await newest();
    await act(async () => { fireEvent.drop(container.querySelector(".photos-card")!, { dataTransfer: { types: ["Files"], files: [picture("shelf.png"), picture("list.pdf", "application/pdf")] } }); });
    expect(screen.getByRole("alert")).toHaveTextContent("Only photos (JPEG, PNG, WebP, HEIC) can be added here.");
    await waitFor(() => expect(vi.mocked(uploadPhoto).mock.calls.map(([file]) => file.name)).toEqual(["shelf.png"]));
  });
});
