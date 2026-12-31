import { act } from "@testing-library/react";
import { vi } from "vitest";

// The server behind a list that loads in portions, with made-up rows: the first
// portion has no cursor, each later one is asked for by its number.
export const failure = (status: number, message: string) =>
  Response.json({ error: { code: "TEST", message, requestId: crypto.randomUUID() } }, { status });

export function portionsOf<T>(rows: T[], size: number) {
  const list = {
    rows,
    // How to answer a portion (counted from 1) in place of its rows.
    answers: new Map<number, () => Promise<Response>>(),
    // Every portion asked for, in the order the requests came.
    asked: [] as number[],
    // Holds a portion back until the returned function is called.
    hold(portion: number, answer = () => list.portion(portion)) {
      let release = () => {};
      const waiting = new Promise<void>((resolve) => { release = resolve; });
      list.answers.set(portion, async () => { await waiting; return answer(); });
      return async () => { list.answers.delete(portion); await act(async () => release()); };
    },
    portion(portion: number) {
      const more = list.rows.length > portion * size;
      return Response.json(list.rows.slice((portion - 1) * size, portion * size),
        { headers: { "X-Has-More": String(more), ...(more && { "X-Next-Cursor": String(portion + 1) }) } });
    },
    answer({ searchParams }: URL) {
      const portion = Number(searchParams.get("cursor") ?? 1);
      list.asked.push(portion);
      return (list.answers.get(portion) ?? (async () => list.portion(portion)))();
    },
  };
  return list;
}

// Answers each request by its method and path ("GET /api/leads"); anything else is
// not found.
export function serve(routes: Record<string, (url: URL, init?: RequestInit) => Response | Promise<Response>>) {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const route = routes[`${init?.method ?? "GET"} ${url.pathname}`];
    return route ? route(url, init) : failure(404, "Not found");
  });
}
