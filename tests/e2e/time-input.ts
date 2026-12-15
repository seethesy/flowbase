import type { Locator, Page } from "@playwright/test";

// A time is a group: an hour box, a minute box and AM | PM. "18:30"
// is entered as 6, 30, PM.
export const timeGroup = (scope: Locator | Page, label: string) =>
  scope.getByRole("group", { name: label, exact: true });

export async function setTime(scope: Locator | Page, label: string, value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  const time = timeGroup(scope, label);
  await time.getByRole("combobox", { name: `${label} hour`, exact: true }).fill(String(hours % 12 || 12));
  await time.getByRole("combobox", { name: `${label} minute`, exact: true }).fill(String(minutes).padStart(2, "0"));
  await time.getByRole("button", { name: hours < 12 ? "AM" : "PM", exact: true }).click();
}

// The time a group shows, as "6:30 PM" ("" when empty).
export async function shownTime(scope: Locator | Page, label: string) {
  const time = timeGroup(scope, label);
  const hour = await time.getByRole("combobox", { name: `${label} hour`, exact: true }).inputValue();
  const minute = await time.getByRole("combobox", { name: `${label} minute`, exact: true }).inputValue();
  const period = await time.locator('button[aria-pressed="true"]').allTextContents();
  return hour || minute || period.length ? `${hour}:${minute} ${period.join("")}` : "";
}

export async function setDateTime(scope: Locator | Page, label: string, value: string) {
  const [date, time] = value.split("T");
  await scope.getByLabel(`${label} date`).fill(date);
  await setTime(scope, `${label} time`, time);
}
