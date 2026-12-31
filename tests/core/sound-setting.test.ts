import { QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The three sound switches: each saves on its own, plays its own sound when it
// is turned on, and goes back when the save fails.
const { playSound, setSoundsOn, request } = vi.hoisted(() => ({ playSound: vi.fn(), setSoundsOn: vi.fn(), request: vi.fn() }));
vi.mock("../../src/app/sounds", () => ({ playSound, setSoundsOn }));
vi.mock("../../src/services/core", () => ({ request }));

import { applySounds, chooseSound } from "../../src/app/sound-setting";
import { queryClient } from "../../src/app/queryClient";
import { SOUND_STORAGE_KEYS, type SoundsChange, type SoundsSetting } from "../../shared/sounds";

// What the server holds: a save answers with every switch, as the API does.
let saved: SoundsSetting;
const answer = (change: SoundsChange) => (saved = { ...saved, ...change });
beforeEach(() => {
  saved = { soundEffects: false, firstLoadSound: false, messageSounds: false };
  queryClient.setQueryData(["sounds"], saved);
  request.mockImplementation(async (_schema: unknown, _path: string, _method: string, change: SoundsChange) => answer(change));
  applySounds({ soundEffects: false, firstLoadSound: false, messageSounds: false });
  vi.clearAllMocks();
});
afterEach(() => {
  queryClient.clear();
  localStorage.clear();
});

it("turning a switch on applies it, plays its own sound once and saves only that switch", async () => {
  await chooseSound("soundEffects", true);
  expect(setSoundsOn).toHaveBeenLastCalledWith({ soundEffects: true, firstLoadSound: false, messageSounds: false });
  expect(playSound.mock.calls).toEqual([["pop"]]);
  expect(request).toHaveBeenLastCalledWith(expect.anything(), "/api/auth/sounds", "PUT", { soundEffects: true });
  await chooseSound("messageSounds", true);
  expect(playSound.mock.calls).toEqual([["pop"], ["message"]]);
  await chooseSound("firstLoadSound", true);
  expect(playSound.mock.calls).toEqual([["pop"], ["message"], ["entrance"]]);
  expect(localStorage.getItem(SOUND_STORAGE_KEYS.firstLoadSound)).toBe("on");
  expect(localStorage.getItem(SOUND_STORAGE_KEYS.messageSounds)).toBe("on");
});

it("turning a switch off plays nothing", async () => {
  applySounds({ soundEffects: true, firstLoadSound: false, messageSounds: true });
  await chooseSound("messageSounds", false);
  expect(playSound).not.toHaveBeenCalled();
});

it("a failed save switches back only its own switch and says so", async () => {
  request.mockImplementation(async (_schema: unknown, _path: string, _method: string, change: SoundsChange) => {
    if (change.soundEffects) throw new Error("The server could not save it.");
    return answer(change);
  });
  const failing = chooseSound("soundEffects", true);
  const saving = chooseSound("messageSounds", true);
  await expect(failing).rejects.toThrow("The server could not save it.");
  await saving;
  expect(setSoundsOn).toHaveBeenLastCalledWith({ soundEffects: false, firstLoadSound: false, messageSounds: true });
  expect(queryClient.getQueryData(["sounds"])).toEqual({ soundEffects: false, firstLoadSound: false, messageSounds: true });
});

it("changing two switches while their setting loads ends with both as chosen, here and on the server", async () => {
  const loads: ((sounds: SoundsSetting) => void)[] = [];
  const queryFn = () => new Promise<SoundsSetting>((resolve) => loads.push(resolve));
  const stop = new QueryObserver(queryClient, { queryKey: ["sounds"], queryFn }).subscribe(() => {});
  void queryClient.invalidateQueries({ queryKey: ["sounds"] });
  await vi.waitFor(() => expect(loads).toHaveLength(1));
  const before = saved;
  const saves = [chooseSound("soundEffects", true), chooseSound("messageSounds", true)];
  loads[0](before);
  await Promise.all(saves);
  const both = { soundEffects: true, firstLoadSound: false, messageSounds: true };
  expect(queryClient.getQueryData(["sounds"])).toEqual(both);
  expect(setSoundsOn).toHaveBeenLastCalledWith(both);
  expect(saved).toEqual(both);
  await vi.waitFor(() => expect(loads).toHaveLength(2));
  loads[1](saved);
  await vi.waitFor(() => expect(queryClient.getQueryState(["sounds"])?.fetchStatus).toBe("idle"));
  expect(queryClient.getQueryData(["sounds"])).toEqual(both);
  stop();
});
