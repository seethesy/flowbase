import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { weekDays, weekStart, type ScheduleWeek, type WeekRole } from "../../shared/schedule";
import { useScheduleAddress } from "../../src/features/staff/schedule-address";
import { ScheduleDay } from "../../src/features/staff/schedule-day";
import { dayPlan, swipeDays } from "../../src/features/staff/schedule-day-plan";
import { TestAuth } from "../auth-provider";

// The phone's one-day Grid: who is listed where, the strip, a swipe, and the
// day and view in the address. Invented names only.
const uuid = (end: string) => `a1000000-0000-4000-8000-0000000000${end}`;
const dana = { id: uuid("01"), name: "Dana Fox" };
const adam = { id: uuid("02"), name: "Adam Hale" };
const nora = { id: uuid("03"), name: "Nora Quinn" };
const role = (end: string, more: Partial<WeekRole>): WeekRole => ({
  id: uuid(end), eventId: uuid("e1"), eventTitle: "Fall gala", position: "Server", assigneeId: null, personName: "", name: "", time: "4PM–11PM", note: "", date: "2026-12-18", ...more,
});
const week: ScheduleWeek = {
  canEdit: true, from: "2026-12-14", days: weekDays("2026-12-14"), staff: [dana, adam, nora],
  roles: [
    role("11", { assigneeId: dana.id, name: dana.name }),
    role("12", { position: "Bartender", personName: "Ian or John", name: "Ian or John" }),
    role("13", { assigneeId: adam.id, name: adam.name, date: "2026-12-19" }),
  ],
  unavailable: [{ id: uuid("21"), userId: nora.id, userName: nora.name, from: "2026-12-18", to: "2026-12-18", startTime: null, endTime: null, note: "Exam", enteredBy: nora.name, changedBy: null }],
  usualWeeks: [],
};
const names = (list: { person: { name: string } }[]) => list.map((each) => each.person.name);

describe("a day's plan", () => {
  it("lists open shifts, then the people with a shift, then those with none, an unavailable one marked", () => {
    const plan = dayPlan(week, week.roles, "2026-12-18");
    expect(plan.open.map((each) => each.position)).toEqual(["Bartender"]);
    expect(names(plan.scheduled)).toEqual(["Dana Fox"]);
    expect(plan.notScheduled.map((each) => [each.person.name, each.state.state])).toEqual([["Adam Hale", "available"], ["Nora Quinn", "off"]]);
  });
  it("leaves someone whose only shift is of another role out of both lists while a role is picked", () => {
    const plan = dayPlan(week, week.roles.filter((each) => each.position === "Bartender"), "2026-12-18");
    expect(names(plan.scheduled)).toEqual([]);
    expect(names(plan.notScheduled)).toEqual(["Adam Hale", "Nora Quinn"]);
  });
  it("keeps the shift of someone who left the staff list", () => {
    const left = role("14", { assigneeId: uuid("09"), name: "Kai Brooks" });
    expect(names(dayPlan({ ...week, roles: [left] }, [left], "2026-12-18").scheduled)).toEqual(["Kai Brooks"]);
  });
});

it("runs a week from Monday to Sunday", () => {
  expect(weekStart("2026-12-18")).toBe("2026-12-14");
  expect(weekStart("2026-12-20")).toBe("2026-12-14");
  expect(weekStart("2026-12-21")).toBe("2026-12-21");
  expect(weekDays("2026-12-28").at(-1)).toBe("2027-01-03");
});

it("reads a swipe to the left as the next day, and a scroll or a tap as none", () => {
  expect(swipeDays({ x: -90, y: 10 })).toBe(1);
  expect(swipeDays({ x: 90, y: -10 })).toBe(-1);
  expect(swipeDays({ x: -90, y: 80 })).toBe(0);
  expect(swipeDays({ x: 20, y: 0 })).toBe(0);
});

function Day({ start = "2026-12-18" }: { start?: string }) {
  const [day, setDay] = useState(start);
  const [picking, setPicking] = useState<WeekRole | null>(null);
  return <ScheduleDay week={week} roles={week.roles} from={weekStart(day)} day={day} today="2026-12-17" onDay={setDay} picking={picking} onPick={setPicking} picker={<p>Pick a person</p>} />;
}
const show = () => render(<MemoryRouter><TestAuth><Day /></TestAuth></MemoryRouter>);

describe("the day on screen", () => {
  it("says each day's shifts in the strip and shows the day pressed there", () => {
    show();
    const strip = screen.getByRole("group", { name: "Day" });
    expect(within(strip).getAllByRole("button")).toHaveLength(7);
    expect(within(strip).getByRole("button", { name: "Fri, Dec 18, 2026, 2 shifts" })).toHaveAttribute("aria-pressed", "true");
    expect(within(strip).getByRole("button", { name: "Thu, Dec 17, 2026, 0 shifts" })).toHaveAttribute("aria-current", "date");
    fireEvent.click(within(strip).getByRole("button", { name: "Sat, Dec 19, 2026, 1 shift" }));
    expect(screen.getByRole("heading", { name: "Sat, Dec 19, 2026 1 shift" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Adam Hale" })).toBeInTheDocument();
  });
  it("keeps people with no shift folded under their number, and marks who is off", () => {
    show();
    const fold = screen.getByRole("button", { name: "Not Scheduled 2" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Nora Quinn" })).toBeNull();
    fireEvent.click(fold);
    expect(screen.getByRole("link", { name: "Nora Quinn" }).closest("li")).toHaveTextContent("Off");
    expect(screen.getByRole("link", { name: "Adam Hale" }).closest("li")).not.toHaveTextContent("Off");
  });
  it("moves a day on a swipe to the side", () => {
    show();
    const list = screen.getByRole("heading", { level: 3 }).parentElement!;
    const swipe = (from: number, to: number) => {
      fireEvent.touchStart(list, { touches: [{ clientX: from, clientY: 200 }] });
      fireEvent.touchEnd(list, { changedTouches: [{ clientX: to, clientY: 205 }] });
    };
    swipe(300, 120);
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Sat, Dec 19, 2026");
    swipe(120, 300);
    swipe(120, 300);
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Thu, Dec 17, 2026");
  });
  it("opens the person picker under the shift pressed, and closes it on a second press", () => {
    show();
    const shift = screen.getByRole("button", { name: /^Server/ });
    fireEvent.click(shift);
    expect(shift.closest("li")).toHaveTextContent("Pick a person");
    fireEvent.click(shift);
    expect(screen.queryByText("Pick a person")).toBeNull();
  });
});

it("keeps the view and the day in the address, and the rest of it", () => {
  function Page() {
    const { view, setView, day, setDay } = useScheduleAddress();
    return <><p data-testid="now">{view} {day ?? "today"} {useLocation().search}</p>
      <button onClick={() => setView("grid")}>Grid</button><button onClick={() => setView("list")}>List</button><button onClick={() => setDay("2026-12-18")}>Friday</button></>;
  }
  render(<MemoryRouter initialEntries={["/staffing/schedule?event=1&day=not-a-day"]}><Page /></MemoryRouter>);
  const now = screen.getByTestId("now");
  expect(now).toHaveTextContent("list today ?event=1&day=not-a-day");
  fireEvent.click(screen.getByText("Grid"));
  fireEvent.click(screen.getByText("Friday"));
  expect(now).toHaveTextContent("grid 2026-12-18 ?event=1&day=2026-12-18&view=grid");
  fireEvent.click(screen.getByText("List"));
  expect(now).toHaveTextContent("list 2026-12-18 ?event=1&day=2026-12-18");
});
