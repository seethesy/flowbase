import type { RunWithDb } from "../../../../worker/hono";

type Db = Parameters<Parameters<RunWithDb>[1]>[0];

// A list a screen loads whole, in portions, measured by a full portion of its
// largest size (../list-cpu.test.ts). Each area has a file of them here, with the
// rows it adds to the 500 clients and 600 events every list starts from.
export type Portion = {
  name: string;
  // The path without its `limit`.
  path: string;
  // Its size in shared/list-pages.ts.
  largest: number;
  // How much of the budget a full portion may take: two thirds, which leaves room
  // for a slower machine, or less for a list with a cost this test doesn't see.
  share?: number;
  // How many of the answer's rows count towards its limit, where not all do.
  counted?: (rows: Record<string, unknown>[]) => number;
};
export type PortionSet = { seed: (db: Db) => Promise<void>; portions: Portion[] };
