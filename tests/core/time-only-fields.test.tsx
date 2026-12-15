import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { FieldValue } from "../../src/components/layout-fields";
import { TestAuth } from "../auth-provider";

// An event's Starts and Ends field boxes ("Time") show only the
// time; the date stays in the Date box (shown as "Dec 5, 2026").
const row = { date: "2026-12-05", startsAt: "2026-12-06T00:00:00.000Z", endsAt: "2026-12-06T04:30:00.000Z" };

it("shows an event's start and end as the time only", () => {
  const { container, rerender } = render(<TestAuth><FieldValue source="events" field="startsAt" row={row} /></TestAuth>);
  expect(container).toHaveTextContent(/^7:00 PM$/);
  rerender(<TestAuth><FieldValue source="events" field="endsAt" row={row} /></TestAuth>);
  expect(container).toHaveTextContent(/^11:30 PM$/);
  rerender(<TestAuth><FieldValue source="events" field="date" row={row} /></TestAuth>);
  expect(container).toHaveTextContent(/^Dec 5, 2026$/);
});

it("keeps the date with the time for other date-and-time fields", () => {
  const { container } = render(<TestAuth><FieldValue source="events" field="bookedAt" row={{ bookedAt: "2026-12-06T00:00:00.000Z" }} /></TestAuth>);
  expect(container.querySelector(".date-time-cell__date")).toHaveTextContent("Dec 5, 2026");
  expect(container.querySelector(".date-time-cell__time")).toHaveTextContent("7:00 PM");
});
