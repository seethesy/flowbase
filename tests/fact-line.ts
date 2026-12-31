import type { MatcherFunction } from "@testing-library/react";

// A line of facts as it reads, "Apr 3 · Sam Lee": its dots are elements of
// their own, so *ByText finds the element whose whole text is the line.
export const factLine = (text: string): MatcherFunction => (_own, element) =>
  readsAs(element) === text && ![...(element?.children ?? [])].some((child) => readsAs(child) === text);

const readsAs = (element: Element | null) => element?.textContent?.replace(/\s+/g, " ").trim();
