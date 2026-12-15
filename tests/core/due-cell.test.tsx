import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DueCell, isOverdue } from "../../src/components/shared";
import { FieldValue } from "../../src/components/layout-fields";

// An open task past its due says Overdue, wherever tasks are listed.
describe("overdue due cells", () => {
  const now = new Date("2026-12-08T17:00:00.000Z");
  it("is overdue only when not done and the due time has passed", () => {
    expect(isOverdue("todo", "2026-12-06T17:00:00.000Z", now)).toBe(true);
    expect(isOverdue("in_progress", "2026-12-08T16:59:00.000Z", now)).toBe(true);
    expect(isOverdue("done", "2026-12-06T17:00:00.000Z", now)).toBe(false);
    expect(isOverdue("todo", "2026-12-10T17:00:00.000Z", now)).toBe(false);
    expect(isOverdue("todo", null, now)).toBe(false);
  });

  it("flags an overdue due date and leaves others plain", () => {
    const { container, rerender } = render(<DueCell dueAt="2026-12-06T17:00:00.000Z" overdue />);
    expect(container.querySelector(".due-cell__flag")?.textContent).toBe("Overdue");
    rerender(<DueCell dueAt="2026-12-10T17:00:00.000Z" overdue={false} />);
    expect(container.querySelector(".due-cell__flag")).toBeNull();
  });

  it("a task card's Due column says Overdue for an open task past due", () => {
    render(<FieldValue source="tasks" field="dueAt" row={{ status: "todo", dueAt: "2020-01-01T17:00:00.000Z" }} />);
    expect(screen.getByText("Overdue")).toBeTruthy();
  });
});
