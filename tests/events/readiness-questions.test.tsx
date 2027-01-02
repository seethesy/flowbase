import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { ReadinessQuestions, readinessDue } from "../../src/features/events/readiness-questions";
import { readinessKindTones } from "../../src/features/common/readiness-kind";
import { readinessKindLabels } from "../../shared/recent-changes";
import { productionApi } from "../../src/services/production";

const base = { eventId: "e0000000-0000-4000-8000-000000000001", key: "one", kind: "data_gap" as const, signature: "v1", question: "Is the loading bay open?", state: "open" as const, response: null, respondedBy: null, respondedAt: null, askedByName: "Jordan Ellis", askedAt: "2026-12-01T14:00:00Z" };
describe("readiness question rows", () => {
  it("counts each state and shows one state at a time through the chips only", async () => {
    render(<ReadinessQuestions questions={[base, { ...base, key: "two", question: "Who brings ice?" }, { ...base, key: "three", question: "Access confirmed?", state: "answered", response: "Yes" }, { ...base, key: "four", question: "Extra table?", state: "dismissed" }]} eventId={base.eventId} onChanged={() => {}} />);
    expect(screen.getByRole("button", { name: "Open 2" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Answered 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dismissed 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Show|Hide) / })).not.toBeInTheDocument();
    expect(screen.queryByText("Access confirmed?")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Answered 1" }));
    expect(screen.getByText("Access confirmed?")).toBeInTheDocument();
    expect(screen.queryByText("Extra table?")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("Extra table?")).toBeInTheDocument();
  });
  it("shows each question's kind in the colour Company Settings gives it", () => {
    const kinds = Object.keys(readinessKindTones) as (keyof typeof readinessKindTones)[];
    render(<ReadinessQuestions questions={kinds.map((kind) => ({ ...base, key: kind, kind, question: `About ${kind}?` }))} onChanged={() => {}} />);
    for (const kind of kinds) {
      const chip = within(screen.getByText(`About ${kind}?`).closest("article")!).getByText(readinessKindLabels[kind]).closest<HTMLElement>(".pill")!;
      expect(chip.style.getPropertyValue("--pill-fg")).toBe(`var(${readinessKindTones[kind].text})`);
      expect(chip.style.getPropertyValue("--pill-bg")).toBe(`var(${readinessKindTones[kind].fill})`);
    }
  });
  it("groups open staff-slot questions into one line per event with Assign", () => {
    const slot = (n: number, eventId = base.eventId, eventTitle = "Holiday party") =>
      ({ ...base, eventId, eventTitle, key: `slot:${n}`, kind: "data_gap" as const, question: `Who fills the Server slot ${n}?` });
    const other = "e0000000-0000-4000-8000-000000000002";
    render(<MemoryRouter><ReadinessQuestions questions={[slot(1), slot(2), slot(3, other, "Board dinner"), base]} onChanged={() => {}} /></MemoryRouter>);
    expect(screen.getByText("Holiday party: 2 open slots")).toBeInTheDocument();
    expect(screen.getByText("Board dinner: 1 open slot")).toBeInTheDocument();
    expect(screen.queryByText(/Who fills the Server slot/)).not.toBeInTheDocument();
    expect(screen.getByText("Is the loading bay open?")).toBeInTheDocument();
    const assign = screen.getAllByRole("link", { name: /^Assign/ });
    expect(assign.map((link) => link.getAttribute("href"))).toEqual([`/events/${base.eventId}?tab=staff`, `/events/${other}?tab=staff`]);
  });
  it("saves an answer against the current signature and refreshes only on success", async () => {
    const respond = vi.spyOn(productionApi, "respond").mockResolvedValue([]);
    const changed = vi.fn();
    render(<ReadinessQuestions questions={[base]} eventId={base.eventId} onChanged={changed} />);
    await userEvent.click(screen.getByRole("button", { name: "Answer" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Answer" }), "Available from 3 PM");
    await userEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(respond).toHaveBeenCalledWith(base.eventId, base, "answered", "Available from 3 PM");
    expect(changed).toHaveBeenCalledOnce();
    respond.mockRestore();
  });
  it("keeps a failed answer available for correction and retry", async () => {
    const respond = vi.spyOn(productionApi, "respond").mockRejectedValue(new Error("This check changed."));
    render(<ReadinessQuestions questions={[base]} onChanged={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Answer" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Answer" }), "Yes");
    await userEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This check changed.");
    expect(screen.getByRole("textbox", { name: "Answer" })).toHaveValue("Yes");
    respond.mockRestore();
  });
  it("shows the answer author and time, and can reopen it", async () => {
    const respond = vi.spyOn(productionApi, "respond").mockResolvedValue([]);
    const check = { ...base, state: "answered" as const, response: "Confirmed", respondedByName: "Jordan Ellis", respondedAt: "2026-12-02T15:00:00Z" };
    render(<ReadinessQuestions questions={[check]} onChanged={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Answered 1" }));
    const row = screen.getByText("Confirmed").closest("article")!;
    expect(row).toHaveTextContent("Jordan Ellis · Dec 2, 2026");
    await userEvent.click(within(row).getByRole("button", { name: "Reopen" }));
    expect(respond).toHaveBeenCalledWith(base.eventId, check, "open", "");
    respond.mockRestore();
  });
  it("uses business-calendar days, including across daylight saving changes", () => {
    expect(readinessDue(null)).toBeNull();
    expect(readinessDue("2026-10-31T12:00:00Z", new Date("2026-11-03T14:00:00Z"))).toMatchObject({ days: -3, overdue: true });
  });
});
