// @vitest-environment node
import { expect, it } from "vitest";
import { pageBelowTab } from "../../src/app/navigation";
import { collapseTrail, trailOnArrival } from "../../src/app/navigation-trail";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

it("keeps short trails and collapses the middle of long ones", () => {
  expect(collapseTrail([1, 2, 3, 4, 5])).toEqual([1, 2, 3, 4, 5]);
  expect(collapseTrail([1, 2, 3, 4, 5, 6])).toEqual([1, 2, null, 5, 6]);
});

it("routes every page back control through TrailBackLink", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith(".tsx") ? [join(dir, entry.name)] : []);
  for (const file of files("src"))
    expect(readFileSync(file, "utf8"), file).not.toMatch(/<(?:Link|button)\b[^>]*className="back-link"/);
});

const event = { to: "/events/e1", label: "Fall gala" };
const content = { to: "/marketing?status=new", label: "Content" };
const album = "/marketing?album=event%3Ae1";
it("knows an album as a page below Content, whatever filter it has", () => {
  expect(pageBelowTab(album)).toBe(album);
  expect(pageBelowTab("/marketing?status=new&album=event:e1")).toBe(album);
  expect(pageBelowTab("/marketing?status=new")).toBeNull();
  expect(pageBelowTab("/events?album=event%3Ae1")).toBeNull();
});
it("keeps the page an album was opened from", () => {
  expect(trailOnArrival({ from: event.to, to: album, current: [], source: [event] })).toEqual([event]);
  expect(trailOnArrival({ from: content.to, to: album, current: [], source: [content] })).toEqual([content]);
  // From a direct address there is nothing to go back to but its tab.
  expect(trailOnArrival({ from: "/", to: album, current: [], source: [] })).toEqual([]);
});
it("stays on the same trail while an album is filtered", () => {
  expect(trailOnArrival({ from: album, to: `${album}&status=posted`, current: [event], source: [event, { to: album, label: "Album" }] })).toEqual([event]);
});
it("starts a new trail on a tab's own page, and adds a step for any other", () => {
  expect(trailOnArrival({ from: album, to: "/marketing?status=new", current: [event], source: [event] })).toEqual([]);
  expect(trailOnArrival({ from: "/clients/c1", to: "/events/e1", current: [], source: [{ to: "/clients/c1", label: "Juniper" }] })).toEqual([{ to: "/clients/c1", label: "Juniper" }]);
});

it("a page's back link skips the pages whose address opens it", () => {
  const pipeline = { to: "/sales/pipeline", label: "Pipeline" };
  const lead = { to: "/leads/l1", label: "Fall gala" };
  const opens = new Map([["/leads/l1", "/events/e1"]]);
  for (const to of ["/events/e1", "/events/e1?tab=history", "/events/e1/operations"])
    expect(trailOnArrival({ from: lead.to, to, current: [], source: [pipeline, lead], opens })).toEqual([pipeline]);
  // Any other page, another event among them, still leads back to it.
  for (const to of ["/clients/c1", "/events/e12"])
    expect(trailOnArrival({ from: lead.to, to, current: [], source: [pipeline, lead], opens })).toEqual([pipeline, lead]);
});
