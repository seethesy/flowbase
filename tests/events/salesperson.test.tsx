import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { SalespersonName } from "../../src/features/events/event-salesperson";

// A known salesperson is a person bubble that opens their staff page.
it("shows the person's name as a bubble to their staff page", () => {
  render(<MemoryRouter><SalespersonName id="38000000-0000-4000-8000-000000000001" name="Jordan Ellis" /></MemoryRouter>);
  const bubble = screen.getByRole("link", { name: "Jordan Ellis" });
  expect(bubble).toHaveAttribute("href", "/staff/38000000-0000-4000-8000-000000000001");
  expect(bubble).toHaveAttribute("data-record-kind", "person");
});
it("never exposes an unmatched user id", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json([]));
  const { container } = render(<SalespersonName id="38000000-0000-4000-8000-000000000099" />);
  expect(await screen.findByText("Unknown user")).toBeInTheDocument();
  expect(container).not.toHaveTextContent("38000000");
});
