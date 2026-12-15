import userEvent from "@testing-library/user-event";
import { hsvHex, toHsv } from "../../src/app/live-edit/color-spectrum";
import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { CopyProvider, useLiveEdit } from "../../src/app/copy";
import { ColorField, ColorPalette } from "../../src/app/live-edit/color-palette";
import { flowbaseColorGroups } from "../../shared/layout-palette";
import { EditorControls, saveAndExit, saveButton, startEditing } from "./editor-controls";

// Every live-edit color control shows the Flowbase colors, then the
// Admin's saved colors; adding and removing one is saved with the live-edit Save.

function Harness({ compact = false }: { compact?: boolean }) {
  const live = useLiveEdit();
  const [color, setColor] = useState<string | undefined>();
  return (
    <>
      <EditorControls />
      {live.editing && (
        <>
          {compact ? <ColorField label="Background color" value={color} onChange={setColor} /> : <>
            <ColorPalette label="Background color" value={color} onChange={setColor} />
            <ColorPalette label="Text color" value={undefined} onChange={() => {}} />
          </>}
        </>
      )}
      <output data-testid="picked">{color ?? ""}</output>
    </>
  );
}

function mount(saved: string[] | null, compact = false) {
  const puts: unknown[] = [];
  let current = saved;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/layout-palette" && method === "GET")
      return Response.json({ palette: current ? { version: 1, colors: current } : null });
    if (path === "/api/layout-palette" && method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { version: 1; colors: string[] };
      puts.push(body);
      current = body.colors;
      return Response.json({ palette: body });
    }
    if (path === "/api/copy") return Response.json({});
    return Response.json({ error: { code: "NOT_FOUND", message: "Not found", requestId: "r" } }, { status: 404 });
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CopyProvider canEdit canEditLayout>
        <Harness compact={compact} />
      </CopyProvider>
    </QueryClientProvider>,
  );
  startEditing();
  return { puts };
}

const background = () => screen.getByRole("group", { name: "Background color: Flowbase colors" });
const yours = (label = "Background color") => screen.getByRole("group", { name: `${label}: Your colors` });

it("shows the Flowbase colors by group, named, then Your colors", async () => {
  mount(["#0f766e"]);
  const names = within(background()).getAllByRole("button").map((button) => button.getAttribute("aria-label"));
  expect(names).toEqual(flowbaseColorGroups.flatMap((group) => group.colors.map((color) => `Background color: ${color.name} ${color.hex}`)));
  expect(within(background()).getByRole("button", { name: "Background color: Flowbase green #327459" })).toHaveAttribute(
    "title",
    "Flowbase green #327459",
  );
  expect(await within(yours()).findByRole("button", { name: "Background color: Your color #0f766e" })).toBeInTheDocument();
  fireEvent.click(within(background()).getByRole("button", { name: "Background color: Red #a91e34" }));
  expect(screen.getByTestId("picked")).toHaveTextContent("#a91e34");
  // The hex input stays.
  expect(screen.getByRole("textbox", { name: "Background color hex" })).toHaveValue("#a91e34");
});

it("adds a color for every control and saves it with Save", async () => {
  const { puts } = mount([]);
  const save = saveButton();
  expect(save).toBeDisabled();
  fireEvent.click(within(yours()).getByRole("button", { name: "+ Add color (hex)" }));
  fireEvent.change(within(yours()).getByRole("textbox", { name: "Background color: new color hex" }), { target: { value: "#327459" } });
  fireEvent.click(within(yours()).getByRole("button", { name: "Add" }));
  expect(within(yours()).getByRole("alert")).toHaveTextContent("That's already a Flowbase color.");
  fireEvent.change(within(yours()).getByRole("textbox", { name: "Background color: new color hex" }), { target: { value: "#0F766E" } });
  fireEvent.click(within(yours()).getByRole("button", { name: "Add" }));
  // Shared by every color control.
  expect(within(yours("Text color")).getByRole("button", { name: "Text color: Your color #0f766e" })).toBeInTheDocument();
  expect(save).toBeEnabled();
  saveAndExit();
  await waitFor(() => expect(puts).toEqual([{ version: 1, colors: ["#0f766e"] }]));
});

it("removes a saved color with its ✕", async () => {
  const { puts } = mount(["#0f766e", "#123456"]);
  fireEvent.click(await within(yours()).findByRole("button", { name: "Remove #0f766e from Your colors" }));
  expect(within(yours()).queryByRole("button", { name: /#0f766e/ })).toBeNull();
  saveAndExit();
  await waitFor(() => expect(puts).toEqual([{ version: 1, colors: ["#123456"] }]));
});

it("opens a shared ColorField by keyboard, edits spectrum/hue and hex, restores Default and closes with Escape", async () => {
  mount([], true);
  const user = userEvent.setup();
  const swatch = screen.getByRole("button", { name: "Pick background color" });
  expect(screen.queryByRole("textbox", { name: "Background color hex" })).toBeNull();
  swatch.focus();
  await user.keyboard("{Enter}");
  expect(swatch).toHaveAttribute("aria-expanded", "true");
  await user.tab();
  expect(screen.getByRole("slider", { name: "Background color spectrum" })).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(screen.getByTestId("picked")).toHaveTextContent("#fffcfc");
  fireEvent.change(screen.getByRole("slider", { name: "Background color hue" }), { target: { value: "180" } });
  expect(screen.getByTestId("picked")).toHaveTextContent("#fcffff");
  const hex = screen.getByRole("textbox", { name: "Background color hex" });
  fireEvent.change(hex, { target: { value: "#0F766E" } });
  expect(screen.getByTestId("picked")).toHaveTextContent("#0f766e");
  fireEvent.change(hex, { target: { value: "#zzzzzz" } });
  expect(hex).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByTestId("picked")).toHaveTextContent("#0f766e");
  await user.click(screen.getByRole("button", { name: "Default" }));
  expect(screen.getByTestId("picked")).toHaveTextContent("");
  await user.keyboard("{Escape}");
  expect(swatch).toHaveAttribute("aria-expanded", "false");
  expect(swatch).toHaveFocus();
  expect(screen.queryByRole("textbox", { name: "Background color hex" })).toBeNull();
});

it("converts the spectrum's HSV values without losing black, white, gray or hue boundaries", () => {
  for (const hex of ["#ffffff", "#000000", "#888888", "#ff0000", "#00ff00", "#0000ff", "#0f766e"]) {
    expect(hsvHex(...toHsv(hex))).toBe(hex);
  }
  expect(hsvHex(360, 1, 1)).toBe("#ff0000");
});

// The Flowbase colors in named groups, each swatch named on hover and
// focus, and the groups usable with the arrow keys.
it("labels each group and names the pointed or focused swatch", () => {
  mount([]);
  const groups = within(background()).getAllByRole("group").map((group) => group.getAttribute("aria-label"));
  expect(groups).toEqual(["Brand", "Neutrals and text", "Accents", "Status backgrounds", "Pastels"]);
  const brand = within(background()).getByRole("group", { name: "Brand" });
  expect(within(brand).getByText("Brand")).toBeVisible();
  expect(within(brand).getAllByRole("button").map((button) => button.getAttribute("title")))
    .toEqual(["Flowbase green #327459", "Dark green #20543f", "Sidebar #202c27", "Soft green #edf3ee", "Background #f7faf6"]);
  const name = () => background().querySelector(".layout-palette-name")!;
  expect(name().textContent).toBe("\u00a0");
  fireEvent.mouseEnter(within(background()).getByRole("button", { name: "Background color: Blue #1d4ed8" }));
  expect(name()).toHaveTextContent("Blue #1d4ed8");
  fireEvent.mouseLeave(within(background()).getByRole("button", { name: "Background color: Blue #1d4ed8" }));
  expect(name().textContent).toBe("\u00a0");
  fireEvent.focus(within(background()).getByRole("button", { name: "Background color: Red #a91e34" }));
  expect(name()).toHaveTextContent("Red #a91e34");
});

it("moves between swatches with the arrow keys and picks with Enter", async () => {
  mount(["#0f766e"]);
  const user = userEvent.setup();
  const swatch = (name: string) => within(background()).getByRole("button", { name: `Background color: ${name}` });
  // One Tab stop for the groups: the first swatch until another is picked.
  const stops = within(background()).getAllByRole("button").filter((button) => button.tabIndex === 0);
  expect(stops).toEqual([swatch("Flowbase green #327459")]);
  swatch("Flowbase green #327459").focus();
  await user.keyboard("{ArrowRight}");
  expect(swatch("Dark green #20543f")).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(swatch("Muted #64746b")).toHaveFocus();
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(swatch("P Creation #c9d9df")).toHaveFocus();
  await user.keyboard("{ArrowLeft}{ArrowUp}");
  expect(swatch("Blue #1d4ed8")).toHaveFocus();
  await user.keyboard("{End}");
  expect(swatch("Complete pastel #e0f2e4")).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(swatch("Complete pastel #e0f2e4")).toHaveFocus();
  await user.keyboard("{Home}{ArrowLeft}{ArrowRight}{Enter}");
  expect(screen.getByTestId("picked")).toHaveTextContent("#20543f");
  expect(swatch("Dark green #20543f")).toHaveAttribute("aria-pressed", "true");
  // Tab leaves the groups for Your colors (unchanged).
  await user.tab();
  expect(await within(yours()).findByRole("button", { name: "Background color: Your color #0f766e" })).toHaveFocus();
});
