import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LeadSourceBubble, originLabel, safeSourceUrl, sourceTone } from "../../src/features/leads/lead-source-bubble";

// The Source bubble links only to a web page, tinted by its site.
describe("lead source bubble", () => {
  it("links only to http and https pages", () => {
    expect(safeSourceUrl("https://www.thumbtack.com/pro-leads/example")).toBe("https://www.thumbtack.com/pro-leads/example");
    expect(safeSourceUrl("http://example.com/lead")).toBe("http://example.com/lead");
    expect(safeSourceUrl("")).toBeNull();
    expect(safeSourceUrl(null)).toBeNull();
    expect(safeSourceUrl("javascript:alert(1)")).toBeNull();
    expect(safeSourceUrl("not a link")).toBeNull();
  });

  it("tints Thumbtack and The Knot, and any other linked source the same", () => {
    expect(sourceTone("Thumbtack")).toBe("thumbtack");
    expect(sourceTone("The Knot")).toBe("knot");
    expect(sourceTone("Bark")).toBe("linked");
  });

  // An event with no source text shows where it came from.
  it("reads Added in app or Imported for an event with no source, and nothing for a lead", () => {
    expect(originLabel("", "app")).toBe("Added in app");
    expect(originLabel("", "import")).toBe("Imported");
    expect(originLabel("  ", "app")).toBe("Added in app");
    expect(originLabel("Bark", "import")).toBeNull();
    for (const channel of ["manual", "collector", "webhook"] as const) expect(originLabel("", channel)).toBeNull();
    expect(originLabel("", undefined)).toBeNull();
  });

  it("draws the origin as a plain grey bubble with no link", () => {
    const app = render(<LeadSourceBubble source="" channel="app" />).container;
    expect(app.textContent).toBe("Added in app");
    expect(app.querySelector(".lead-source--plain")).not.toBeNull();
    expect(app.querySelector("a")).toBeNull();
    expect(render(<LeadSourceBubble source="" channel="import" url="https://example.com" />).container.textContent).toBe("Imported");
    expect(render(<LeadSourceBubble source="" channel="manual" />).container.textContent).toBe("—");
  });
});
