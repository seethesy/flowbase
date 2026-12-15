import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { badTimePart, joinTime, minuteSuggestions, splitTime } from "../../shared/time";
import { TimeInput } from "../../src/components/shared/time-input";

// FLOW-691: a time is an hour box (1-12), a minute box and an AM | PM toggle;
// the stored value stays HH:mm.

afterEach(cleanup);

describe("12-hour parts ↔ HH:mm", () => {
  it("turns midnight and noon into 12 AM and 12 PM and back (AC2)", () => {
    expect(joinTime({ hour: "12", minute: "00", period: "AM" })).toBe("00:00");
    expect(joinTime({ hour: "12", minute: "00", period: "PM" })).toBe("12:00");
    expect(joinTime({ hour: "7", minute: "30", period: "PM" })).toBe("19:30");
    expect(joinTime({ hour: "9", minute: "5", period: "AM" })).toBe("09:05");
    expect(splitTime("00:00")).toEqual({ hour: "12", minute: "00", period: "AM" });
    expect(splitTime("12:00")).toEqual({ hour: "12", minute: "00", period: "PM" });
    // AC5: an event at 18:00 shows 6 : 00 PM.
    expect(splitTime("18:00")).toEqual({ hour: "6", minute: "00", period: "PM" });
    expect(splitTime("")).toEqual({ hour: "", minute: "", period: "" });
  });

  it("is empty with no parts, incomplete with some, and refuses an hour past 12 or a minute past 59 (AC3)", () => {
    expect(joinTime({ hour: "", minute: "", period: "" })).toBe("");
    expect(joinTime({ hour: "7", minute: "", period: "PM" })).toBeNull();
    expect(joinTime({ hour: "7", minute: "30", period: "" })).toBeNull();
    expect(joinTime({ hour: "7", minute: "75", period: "PM" })).toBeNull();
    expect(badTimePart({ hour: "7", minute: "75", period: "PM" })).toBe("minute");
    expect(badTimePart({ hour: "13", minute: "00", period: "PM" })).toBe("hour");
    expect(badTimePart({ hour: "0", minute: "", period: "" })).toBe("hour");
    expect(badTimePart({ hour: "7", minute: "", period: "" })).toBeNull();
  });

  it("suggests quarter hours by default and follows the business's interval", () => {
    expect(minuteSuggestions(15)).toEqual(["00", "15", "30", "45"]);
    expect(minuteSuggestions(30)).toEqual(["00", "30"]);
    expect(minuteSuggestions(5)).toHaveLength(12);
  });
});

function Harness({ initial = "", required = false, compact = false, onSave = () => undefined }: { initial?: string; required?: boolean; compact?: boolean; onSave?: (value: string) => void }) {
  const [value, setValue] = useState(initial);
  return <form onSubmit={(event) => { event.preventDefault(); onSave(value); }} noValidate>
    <TimeInput aria-label="Start time" value={value} required={required} compact={compact} onChange={(event) => setValue(event.target.value)} />
    <output data-testid="stored">{value}</output>
    <button type="submit">Save</button>
  </form>;
}

const hour = () => screen.getByRole("combobox", { name: "Start time hour" });
const minute = () => screen.getByRole("combobox", { name: "Start time minute" });

describe("TimeInput", () => {
  it("takes 7, Tab, 30, Tab, P from the keyboard and stores 19:30 (AC1)", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(hour());
    await user.keyboard("7");
    await user.tab();
    await user.keyboard("30");
    await user.tab();
    expect(screen.getByRole("button", { name: "AM" })).toHaveFocus();
    await user.keyboard("p");
    expect(screen.getByTestId("stored")).toHaveTextContent("19:30");
    expect(screen.getByRole("button", { name: "PM" })).toHaveAttribute("aria-pressed", "true");
  });

  it("pads a one-digit minute on leaving and refuses minute 75 with the field error (AC3)", async () => {
    const user = userEvent.setup();
    render(<Harness initial="18:00" />);
    await user.clear(minute());
    await user.type(minute(), "7");
    await user.tab();
    expect(minute()).toHaveValue("07");
    expect(screen.getByTestId("stored")).toHaveTextContent("18:07");
    await user.clear(minute());
    await user.type(minute(), "75");
    expect(screen.getByRole("alert")).toHaveTextContent("Use a minute from 00 to 59");
    expect(minute()).toHaveAttribute("aria-invalid", "true");
    // The last good time is kept.
    expect(screen.getByTestId("stored")).toHaveTextContent("18:07");
  });

  it("blocks Save on a required time with only the hour and focuses the minute box (AC4)", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Harness required onSave={onSave} />);
    await user.type(hour(), "7");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(minute()).toHaveFocus();
    expect(await screen.findByRole("alert")).toHaveTextContent("Pick the hour, minute and AM or PM");
  });

  it("shows an existing 18:00 as 6 : 00 PM, and an empty time as -- with no AM or PM (AC5)", () => {
    render(<Harness initial="18:00" />);
    expect(hour()).toHaveValue("6");
    expect(minute()).toHaveValue("00");
    expect(screen.getByRole("button", { name: "PM" })).toHaveAttribute("aria-pressed", "true");
    cleanup();
    render(<Harness />);
    expect(hour()).toHaveAttribute("placeholder", "--");
    expect(screen.getByRole("button", { name: "AM" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "PM" })).toHaveAttribute("aria-pressed", "false");
  });

  // FLOW-850 (R3): the compact group's clear is a small × inside it, there for
  // a required time too, and only while the time has a value.
  it("in compact form clears with a × inside the group, a required time too", async () => {
    const user = userEvent.setup();
    render(<Harness initial="18:00" required compact />);
    const group = screen.getByRole("group", { name: "Start time" });
    expect(group).toHaveClass("time-input--compact");
    const clear = screen.getByRole("button", { name: "Clear Start time" });
    expect(group).toContainElement(clear);
    expect(clear).not.toHaveTextContent("Clear");
    await user.click(clear);
    expect(screen.getByTestId("stored")).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: "Clear Start time" })).toBeNull();
    cleanup();
    // Without compact a required time has no clear.
    render(<Harness initial="18:00" required />);
    expect(screen.queryByRole("button", { name: "Clear Start time" })).toBeNull();
  });

  it("clears an optional time, and reads a whole time pasted into the hour box", async () => {
    const user = userEvent.setup();
    render(<Harness initial="09:30" />);
    await user.click(screen.getByRole("button", { name: "Clear Start time" }));
    expect(screen.getByTestId("stored")).toBeEmptyDOMElement();
    await user.click(hour());
    await user.paste("7:45 pm");
    expect(screen.getByTestId("stored")).toHaveTextContent("19:45");
    expect(minute()).toHaveValue("45");
  });
});
