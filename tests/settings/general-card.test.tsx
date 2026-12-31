import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GoogleCalendarStatus } from "../../shared/google-calendar";

// Settings' General card: one line per setting, its hint on its name and as its
// control's description, and every choice saved at once.
const app = vi.hoisted(() => ({
  chooseAppearance: vi.fn(), chooseSound: vi.fn(), chooseAnimations: vi.fn(), chooseShowPictures: vi.fn(), deviceReduces: false,
  google: null as unknown, connect: vi.fn(), disconnect: vi.fn(), replace: vi.fn(),
}));
vi.mock("../../src/app/permissions", () => ({ usePermissions: () => ({ actor: null, can: () => true }) }));
vi.mock("../../src/app/appearance", () => ({ useAppearance: () => ["light", app.chooseAppearance] }));
vi.mock("../../src/app/sound-setting", () => ({
  useSounds: () => ({ soundEffects: false, firstLoadSound: true, messageSounds: true }), chooseSound: app.chooseSound,
}));
vi.mock("../../src/app/animation-setting", () => ({
  useAnimations: () => [true, app.chooseAnimations], useDeviceReducesMotion: () => app.deviceReduces,
}));
vi.mock("../../src/app/profile-pictures", () => ({ useShowPictures: () => [true, app.chooseShowPictures] }));
vi.mock("../../src/app/useResource", async (original) => ({
  ...(await original<typeof import("../../src/app/useResource")>()),
  useResource: () => ({ data: app.google, reload: () => {}, replace: app.replace }),
}));
vi.mock("../../src/services/google-calendar", () => ({ googleCalendarApi: { connect: app.connect, disconnect: app.disconnect } }));
const { GeneralCard } = await import("../../src/features/settings/tabs/general");

const google: GoogleCalendarStatus = { configured: true, connected: false, needsReconnect: false, lastSyncedAt: null };
const open = (path = "/settings") => render(<MemoryRouter initialEntries={[path]}><GeneralCard /></MemoryRouter>);
const names = () => [...document.querySelectorAll(".setting-row__name button")].map((name) => name.textContent);
const soundHint = "Play when you press a button, save, delete, change page or get an error.";

beforeEach(() => {
  vi.clearAllMocks();
  app.chooseAppearance.mockResolvedValue(undefined);
  app.chooseSound.mockResolvedValue(undefined);
  app.chooseAnimations.mockResolvedValue(undefined);
  app.chooseShowPictures.mockResolvedValue(undefined);
  app.deviceReduces = false;
  app.google = google;
});

describe("the General card", () => {
  it("holds its settings in order, Google Calendar only once it is set up", () => {
    const { unmount } = open();
    expect(screen.getByRole("heading", { name: "General" })).toBeTruthy();
    expect(names()).toEqual(["Appearance", "Sound Effects", "First-Load Sound", "Message Sounds", "Animations", "Show Profile Pictures", "Google Calendar"]);
    unmount();
    app.google = { ...google, configured: false };
    open();
    expect(names()).toEqual(["Appearance", "Sound Effects", "First-Load Sound", "Message Sounds", "Animations", "Show Profile Pictures"]);
  });

  it("describes each control with its setting's one-sentence hint", () => {
    open();
    const described = [
      screen.getByRole("radiogroup", { name: "Appearance" }),
      ...["Sound Effects", "First-Load Sound", "Message Sounds", "Animations", "Show Profile Pictures"].map((name) => screen.getByRole("switch", { name })),
      screen.getByRole("button", { name: "Connect" }),
    ];
    for (const control of described) {
      const hint = document.getElementById(control.getAttribute("aria-describedby")!)!;
      expect(hint).toHaveAttribute("role", "tooltip");
      expect(hint.textContent).toMatch(/^[^.]+\.$/);
    }
    expect(screen.getByRole("switch", { name: "Sound Effects" })).toHaveAccessibleDescription(soundHint);
  });

  it("shows the hint on hovering, focusing and tapping the name, and Escape closes it", async () => {
    open();
    const user = userEvent.setup();
    const name = screen.getByRole("button", { name: "Sound Effects" });
    const shown = () => document.querySelector(".hint-tip__text[data-open]")?.textContent ?? null;
    expect(shown()).toBeNull();
    await user.hover(name);
    expect(shown()).toBe(soundHint);
    await user.unhover(name);
    expect(shown()).toBeNull();
    fireEvent.focus(name);
    expect(shown()).toBe(soundHint);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(shown()).toBeNull();
    fireEvent.click(name);
    expect(shown()).toBe(soundHint);
    // A phone may report the mouse leaving right after the tap: the hint stays
    // until a press somewhere else.
    fireEvent.mouseLeave(name.parentElement!);
    expect(shown()).toBe(soundHint);
    fireEvent.pointerDown(document.body);
    expect(shown()).toBeNull();
    expect(app.chooseSound).not.toHaveBeenCalled();
  });

  it("saves each choice at once", async () => {
    open();
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: "Dark" }));
    expect(app.chooseAppearance).toHaveBeenCalledWith("dark");
    await user.click(screen.getByRole("switch", { name: "Sound Effects" }));
    expect(app.chooseSound).toHaveBeenLastCalledWith("soundEffects", true);
    await user.click(screen.getByRole("switch", { name: "First-Load Sound" }));
    expect(app.chooseSound).toHaveBeenLastCalledWith("firstLoadSound", false);
    await user.click(screen.getByRole("switch", { name: "Message Sounds" }));
    expect(app.chooseSound).toHaveBeenLastCalledWith("messageSounds", false);
    await user.click(screen.getByRole("switch", { name: "Animations" }));
    expect(app.chooseAnimations).toHaveBeenCalledWith(false);
    const pictures = screen.getByRole("switch", { name: "Show Profile Pictures" });
    expect(pictures).toHaveAccessibleDescription("Off shows everyone's initials instead of their picture.");
    await user.click(pictures);
    expect(app.chooseShowPictures).toHaveBeenCalledWith(false);
  });

  it("says on its own row why a choice wasn't saved, and when the device reduces motion", async () => {
    app.deviceReduces = true;
    app.chooseSound.mockRejectedValue(new Error("The server could not save it."));
    open();
    const row = (name: string) => screen.getByRole("switch", { name }).closest<HTMLElement>(".setting-row")!;
    expect(within(row("Animations")).getByRole("note")).toHaveTextContent("Your device is set to reduce motion.");
    fireEvent.click(screen.getByRole("switch", { name: "Message Sounds" }));
    expect(await within(row("Message Sounds")).findByRole("alert")).toHaveTextContent("The server could not save it.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("disconnects Google Calendar and shows what its sign-in reported", async () => {
    app.google = { ...google, connected: true, lastSyncedAt: "2026-12-10T15:00:00.000Z" };
    app.disconnect.mockResolvedValue(google);
    open("/settings?google=connected");
    expect(await screen.findByRole("status")).toHaveTextContent("Google Calendar connected.");
    const row = screen.getByRole("button", { name: "Disconnect" }).closest<HTMLElement>(".setting-row")!;
    expect(row).toHaveTextContent("Connected. Your Ace CRM events are copied");
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(app.replace).toHaveBeenCalledWith(google));
  });

  it("has its Google Calendar buttons back when Google returns to the same page", async () => {
    app.connect.mockResolvedValue({ url: "#google" });
    render(<MemoryRouter initialEntries={["/settings"]}><GeneralCard /><Link to="/settings?google=connected">Back from Google</Link></MemoryRouter>);
    const connect = screen.getByRole("button", { name: "Connect" });
    fireEvent.click(connect);
    await waitFor(() => expect(app.connect).toHaveBeenCalled());
    expect(connect).toBeDisabled();
    app.google = { ...google, connected: true };
    fireEvent.click(screen.getByRole("link", { name: "Back from Google" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Disconnect" })).toBeEnabled());
  });

  it("offers Reconnect when Google refused the access, and says why connecting failed", async () => {
    app.google = { ...google, connected: true, needsReconnect: true };
    app.connect.mockRejectedValue(new Error("Google isn't answering."));
    open();
    const reconnect = screen.getByRole("button", { name: "Reconnect" });
    fireEvent.click(reconnect);
    expect(await screen.findByRole("alert")).toHaveTextContent("Google isn't answering.");
    expect(reconnect).toBeEnabled();
  });
});
