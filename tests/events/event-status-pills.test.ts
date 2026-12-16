// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { eventStatuses, eventStatusLabels } from "../../shared/core-records";
import { leadStatuses } from "../../shared/leads";

// The event status pills: Pending, Preparation and Finished each have a muted
// pastel fill with dark text, Canceled is the neutral pill, and the calendar's
// own pills and chips take the same colours. Lead statuses keep theirs.
const tokens = readFileSync("src/styles/tokens.css", "utf8");
const [light] = tokens.split('@media screen {\n  :root[data-theme="dark"]');
const token = (name: string) => light.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m"))?.[1].trim();
const globals = readFileSync("src/styles/globals.css", "utf8");
const calendar = readFileSync("src/features/events/calendar.css", "utf8");
// The --status-bg and --status-fg a class sets, as the token names it reads.
const pill = (css: string, selector: string) => {
  const rule = css.match(new RegExp(`^${selector.replace(/[.\\-]/g, "\\$&")} \\{([^}]+)\\}`, "m"))?.[1] ?? "";
  const read = (name: string) => rule.match(new RegExp(`${name}: var\\((--[\\w-]+)\\)`))?.[1];
  return { bg: read("--status-bg"), fg: read("--status-fg") };
};

describe("event status pills", () => {
  it("name the four event statuses", () => {
    expect(eventStatuses.map((status) => eventStatusLabels[status])).toEqual(["Pending", "Preparation", "Finished", "Canceled"]);
  });

  it("are pastel yellow for Pending, pastel red for Preparation and pale green for Finished", () => {
    const colours = (status: string) => {
      const { bg, fg } = pill(globals, `.status-pill--${status}`);
      return [token(bg!), token(fg!)];
    };
    expect(colours("pending")).toEqual(["#fbe4a7", "#463b29"]);
    expect(colours("preparation")).toEqual(["#f3d9d5", "#8c3a31"]);
    expect(colours("finished")).toEqual(["#e2e8e3", "#20543f"]);
  });

  it("show Canceled as the neutral pill", () => {
    expect(pill(globals, ".status-pill--canceled")).toEqual({ bg: "--tone-neutral-bg", fg: "--tone-neutral-fg" });
    expect(pill(calendar, ".status-pill--calendar-lost")).toEqual({ bg: "--tone-neutral-bg", fg: "--tone-neutral-fg" });
  });

  it("are the same colours on the calendar's pills and chips", () => {
    for (const [group, status] of [["pending", "pending"], ["confirmed", "preparation"], ["done", "finished"]]) {
      const colours = pill(globals, `.status-pill--${status}`);
      expect(pill(calendar, `.status-pill--calendar-${group}`), group).toEqual(colours);
      expect(pill(calendar, `.calendar-panel .calendar-group-${group}`), group).toEqual(colours);
    }
  });

  it("leave each lead status its own pill", () => {
    for (const status of leadStatuses)
      expect(pill(globals, `.status-pill--${status}`), status).toEqual({ bg: `--status-${status}-bg`, fg: `--status-${status}-fg` });
    expect(token("--status-closed-bg")).toBe("#a1261d");
  });
});
