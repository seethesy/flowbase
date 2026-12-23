import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The two sound switches: each saves on its own, plays its own sound when it
// is turned on, and goes back when the save fails.
const { playSound, setSoundsOn, request } = vi.hoisted(() => ({ playSound: vi.fn(), setSoundsOn: vi.fn(), request: vi.fn() }));
vi.mock("../../src/app/sounds", () => ({ playSound, setSoundsOn }));
vi.mock("../../src/services/core", () => ({ request }));

import { applySounds, chooseSound } from "../../src/app/sound-setting";
import { queryClient } from "../../src/app/queryClient";
import { SOUND_STORAGE_KEYS } from "../../shared/sounds";

beforeEach(() => {
  request.mockResolvedValue({});
  applySounds({ soundEffects: false, messageSounds: false });
  vi.clearAllMocks();
});
afterEach(() => {
  queryClient.clear();
  localStorage.clear();
});

it("turning a switch on applies it, plays its own sound once and saves only that switch", async () => {
  await chooseSound("soundEffects", true);
  expect(setSoundsOn).toHaveBeenLastCalledWith({ soundEffects: true, messageSounds: false });
  expect(playSound.mock.calls).toEqual([["pop"]]);
  expect(request).toHaveBeenLastCalledWith(expect.anything(), "/api/auth/sounds", "PUT", { soundEffects: true });
  await chooseSound("messageSounds", true);
  expect(playSound.mock.calls).toEqual([["pop"], ["message"]]);
  expect(localStorage.getItem(SOUND_STORAGE_KEYS.messageSounds)).toBe("on");
});

it("turning a switch off plays nothing", async () => {
  applySounds({ soundEffects: true, messageSounds: true });
  await chooseSound("messageSounds", false);
  expect(playSound).not.toHaveBeenCalled();
});

it("a failed save switches back only its own switch and says so", async () => {
  request.mockImplementation(async (_schema: unknown, _path: string, _method: string, change: { soundEffects?: boolean }) => {
    if (change.soundEffects) throw new Error("The server could not save it.");
    return {};
  });
  const failing = chooseSound("soundEffects", true);
  const saving = chooseSound("messageSounds", true);
  await expect(failing).rejects.toThrow("The server could not save it.");
  await saving;
  expect(setSoundsOn).toHaveBeenLastCalledWith({ soundEffects: false, messageSounds: true });
  expect(queryClient.getQueryData(["sounds"])).toEqual({ soundEffects: false, messageSounds: true });
});
