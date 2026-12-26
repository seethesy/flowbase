import { expect } from "vitest";

// A list that answers a page at a time, walked to its end the way a screen does:
// each page's rows, and every row in order.
export async function everyPage<Row>(ask: (path: string) => Response | Promise<Response>, path: string) {
  const pages: Row[][] = [];
  let cursor: string | null = null;
  do {
    const response: Response = await ask(cursor ? `${path}${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(cursor)}` : path);
    expect(response.status).toBe(200);
    pages.push((await response.json()) as Row[]);
    cursor = response.headers.get("X-Has-More") === "true" ? response.headers.get("X-Next-Cursor") : null;
    expect(pages.length).toBeLessThan(100);
  } while (cursor);
  return { pages, rows: pages.flat() };
}
