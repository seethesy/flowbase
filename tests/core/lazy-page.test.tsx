import { render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { expect, it, vi } from "vitest";
import { lazyPage } from "../../src/app/page-transition";

// A page's code loads when the page first opens, or ahead of it (preload).
const load = () => vi.fn(async () => ({ default: () => <p>The page</p> }));

it("shows the fallback while a page's code loads", async () => {
  const code = load();
  const Page = lazyPage(code);
  render(<Suspense fallback={<p>Loading</p>}><Page /></Suspense>);
  expect(screen.getByText("Loading")).toBeInTheDocument();
  expect(await screen.findByText("The page")).toBeInTheDocument();
});

it("draws a page whose code was fetched ahead at once, with no fallback", async () => {
  const code = load();
  const Page = lazyPage(code);
  await Page.preload();
  render(<Suspense fallback={<p>Loading</p>}><Page /></Suspense>);
  expect(screen.getByText("The page")).toBeInTheDocument();
  expect(code).toHaveBeenCalledTimes(1);
});
