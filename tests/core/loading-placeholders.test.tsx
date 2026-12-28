import { readFileSync } from "node:fs";
import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../../src/components/shared/table-features";
import { TestAuth } from "../auth-provider";
import {
  CardPlaceholder,
  FormPlaceholder,
  LOADING_DELAY_MS,
  PLACEHOLDER_MIN_MS,
  TablePlaceholder,
  rememberRowCount,
  useLoadingHold,
} from "../../src/components/shared/loading";
import { DataTable, LoadingSkeleton } from "../../src/components/shared";

// First loads show still placeholders shaped like what is coming: after the
// delay only, kept long enough not to flash, announced once per region.
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const shownPlaceholders = () => document.querySelectorAll(".placeholder--shown");

describe("useLoadingHold", () => {
  it("is false as soon as a load that ends inside the delay ends", () => {
    const { result, rerender } = renderHook(({ loading }) => useLoadingHold(loading), { initialProps: { loading: true } });
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS - 50); });
    rerender({ loading: false });
    expect(result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS * 2); });
    expect(result.current).toBe(false);
  });

  it("keeps a shown placeholder at least the minimum time, then lets go", () => {
    const { result, rerender } = renderHook(({ loading }) => useLoadingHold(loading), { initialProps: { loading: true } });
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS + 10); });
    rerender({ loading: false });
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(PLACEHOLDER_MIN_MS - 20); });
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(20); });
    expect(result.current).toBe(false);
  });

  it("lets go at once when the load outlasted the minimum", () => {
    const { result, rerender } = renderHook(({ loading }) => useLoadingHold(loading), { initialProps: { loading: true } });
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS + PLACEHOLDER_MIN_MS + 50); });
    rerender({ loading: false });
    expect(result.current).toBe(false);
  });
});

describe("the placeholders", () => {
  it("a table placeholder has the real header, grey rows, aria-busy and one status, shown only after the delay", () => {
    render(<TablePlaceholder columns={["Name", "Status", "Owner"]} rows={5} />);
    const region = document.querySelector("[data-placeholder='table']")!;
    expect(region).toHaveAttribute("aria-busy", "true");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status", { name: "Loading Records" })).toBeInTheDocument();
    expect([...region.querySelectorAll("th")].map((cell) => cell.textContent)).toEqual(["Name", "Status", "Owner"]);
    expect(region.querySelectorAll("tbody tr")).toHaveLength(5);
    expect(region.querySelectorAll("tbody tr:first-child td .placeholder-bar")).toHaveLength(3);
    expect(region.querySelector(".placeholder__shape")).toHaveAttribute("aria-hidden", "true");
    expect(shownPlaceholders()).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS); });
    expect(shownPlaceholders()).toHaveLength(1);
  });

  it("a table placeholder draws the last row count its table showed, else a page", () => {
    const { unmount } = render(<TablePlaceholder columns={["Name"]} rowsKey="test.placeholder-count" pageSize={10} />);
    expect(document.querySelectorAll("tbody tr")).toHaveLength(10);
    unmount();
    rememberRowCount("test.placeholder-count", 3);
    render(<TablePlaceholder columns={["Name"]} rowsKey="test.placeholder-count" pageSize={10} />);
    expect(document.querySelectorAll("tbody tr")).toHaveLength(3);
  });

  it("a phone table placeholder draws cards", () => {
    render(<TablePlaceholder columns={["Name"]} rows={4} phone />);
    expect(document.querySelectorAll(".table-phone-card")).toHaveLength(4);
    expect(document.querySelector("table")).toBeNull();
  });

  it("a card placeholder can carry the card's real header; nested placeholders announce once", () => {
    render(<CardPlaceholder title="My Tasks" variant="list" lines={3} />);
    // The header is real text (the shapes are hidden from screen readers).
    expect(document.querySelector(".section-heading h2")).toHaveTextContent("My Tasks");
    expect(document.querySelectorAll(".placeholder-list .placeholder-bar")).toHaveLength(3);
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("a form placeholder draws a label and a field box per field", () => {
    render(<FormPlaceholder labels={["Name", "Email"]} />);
    expect(document.querySelectorAll(".placeholder-field")).toHaveLength(2);
    expect(document.querySelectorAll(".placeholder-field__box")).toHaveLength(2);
    expect(screen.getByText("Email")).toBeInTheDocument();
  });

  it("LoadingSkeleton is a card placeholder, with no spinner and no visible Loading line", () => {
    render(<LoadingSkeleton />);
    expect(document.querySelector("[data-placeholder='card']")).not.toBeNull();
    expect(document.querySelector(".loading-spinner")).toBeNull();
    expect(screen.getByRole("status")).toHaveClass("sr-only");
  });
});

describe("DataTable's first load", () => {
  type Row = { id: string; name: string; status: string };
  const columns: ColumnDef<Row, unknown>[] = [{ accessorKey: "name", header: "Name" }, { accessorKey: "status", header: "Status" }];
  const rows = (count: number): Row[] => Array.from({ length: count }, (_, index) => ({ id: `r${index}`, name: `Row ${index}`, status: "Open" }));

  it("draws its headers and grey rows in place of the rows and empty state, then the rows in the same card", () => {
    const view = render(<TestAuth><DataTable data={[]} loading columns={columns} copyKey="test.first-load" /></TestAuth>);
    const card = document.querySelector(".table-card")!;
    expect(card).toHaveAttribute("aria-busy", "true");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect([...card.querySelectorAll("th")].map((cell) => cell.textContent)).toEqual(["Name", "Status"]);
    expect(card.querySelectorAll("tbody.placeholder-body tr")).toHaveLength(25);
    expect(screen.queryByText("Nothing here yet.")).toBeNull();
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS); });
    view.rerender(<TestAuth><DataTable data={rows(4)} columns={columns} copyKey="test.first-load" /></TestAuth>);
    // Held until it has shown long enough.
    expect(card.querySelector("tbody.placeholder-body")).not.toBeNull();
    act(() => { vi.advanceTimersByTime(PLACEHOLDER_MIN_MS); });
    expect(card.querySelector("tbody.placeholder-body")).toBeNull();
    expect(card).not.toHaveAttribute("aria-busy");
    expect(card.querySelectorAll("tbody tr")).toHaveLength(4);
    view.unmount();
    // The next first load draws the four rows it showed.
    render(<TestAuth><DataTable data={[]} loading columns={columns} copyKey="test.first-load" /></TestAuth>);
    expect(document.querySelectorAll("tbody.placeholder-body tr")).toHaveLength(4);
  });

  it("takes the first load from a paged list", () => {
    render(<TestAuth><DataTable data={[]} columns={columns} copyKey="test.first-load-paged"
      paging={{ hasMore: false, loadingMore: false, loadMore: () => {}, loading: true }} /></TestAuth>);
    expect(document.querySelector("tbody.placeholder-body")).not.toBeNull();
  });
});

describe("placeholder styles", () => {
  const css = readFileSync("src/components/shared/loading.css", "utf8");
  const tokens = readFileSync("src/styles/tokens.css", "utf8");
  const placeholderRules = css.split("}").filter((rule) => /(^|[\s,>])\.placeholder/.test(rule.split("{")[0]));

  it("never animate", () => {
    expect(placeholderRules.length).toBeGreaterThan(5);
    for (const rule of placeholderRules) expect(rule).not.toMatch(/animation|transition/);
  });

  it("draw from the placeholder token, defined for light and dark, with no colour literal", () => {
    for (const rule of placeholderRules) expect(rule).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(placeholderRules.some((rule) => rule.includes("var(--placeholder-fill)"))).toBe(true);
    expect(tokens.match(/--placeholder-fill:/g)).toHaveLength(2);
  });
});
