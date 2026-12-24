import { beforeEach, describe, expect, it } from "vitest";
import { insertAtCursor, recentEmoji, rememberEmoji, shortcodeAt } from "../../src/features/home/emoji-picker";
import { emojiGroups, searchEmoji } from "../../src/features/home/emoji-data";

// The composer's emoji helpers.
describe("emoji list", () => {
  it("has the six tabs with 150-odd emoji, each named for search", () => {
    expect(emojiGroups.map((group) => group.label)).toEqual([
      "Smileys", "People", "Food & Drink", "Celebration", "Objects", "Symbols",
    ]);
    const all = emojiGroups.flatMap((group) => group.emoji);
    expect(all.length).toBeGreaterThanOrEqual(140);
    expect(all.length).toBeLessThanOrEqual(250);
    expect(new Set(all.map(([emoji]) => emoji)).size).toBe(all.length);
    for (const [, names] of all) expect(names.trim().length).toBeGreaterThan(0);
  });

  it("finds 🍕 for pi and 🎉 for party, names that start with the search first", () => {
    expect(searchEmoji("pi")[0]?.emoji).toBe("🍕");
    expect(searchEmoji("party").map((each) => each.emoji)).toContain("🎉");
    expect(searchEmoji("p")).toEqual([]);
    expect(searchEmoji("zzzz")).toEqual([]);
    expect(searchEmoji("ea", 3)).toHaveLength(3);
  });
});

describe("shortcodeAt", () => {
  it("suggests from two letters after a colon at a word start, up to the cursor", () => {
    expect(shortcodeAt("see you :th", 11)).toEqual({ start: 8, query: "th" });
    expect(shortcodeAt(":pi", 3)).toEqual({ start: 0, query: "pi" });
    expect(shortcodeAt("see you :t", 10)).toBeNull();
    expect(shortcodeAt("at 10:30", 8)).toBeNull();
    expect(shortcodeAt("see you :th later", 11)).toEqual({ start: 8, query: "th" });
    expect(shortcodeAt("see you :th later", 17)).toBeNull();
  });
});

describe("insertAtCursor", () => {
  it("puts the emoji at the cursor, replacing a selection, and moves the cursor after it", () => {
    const box = document.createElement("textarea");
    box.value = "see you tonight";
    box.setSelectionRange(7, 7);
    expect(insertAtCursor(box, "🎉")).toEqual({ value: "see you🎉 tonight", cursor: 9 });
    box.setSelectionRange(8, 15);
    expect(insertAtCursor(box, "🍕")).toEqual({ value: "see you 🍕", cursor: 10 });
  });
});

describe("recent emoji", () => {
  beforeEach(() => window.localStorage.clear());
  it("keeps the last 16 picked, newest first, without repeats", () => {
    expect(recentEmoji()).toEqual([]);
    rememberEmoji("🎉");
    rememberEmoji("🍕");
    rememberEmoji("🎉");
    expect(recentEmoji()).toEqual(["🎉", "🍕"]);
    for (let i = 0; i < 20; i++) rememberEmoji(String.fromCodePoint(0x1f600 + i));
    expect(recentEmoji()).toHaveLength(16);
    expect(recentEmoji()).not.toContain("🍕");
  });
  it("ignores a broken stored value", () => {
    window.localStorage.setItem("flowbase.emoji.recent", "{not json");
    expect(recentEmoji()).toEqual([]);
  });
});
