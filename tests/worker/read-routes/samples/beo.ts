import { madeUpDocument } from "../documents";
import type { Samples } from "../stand-in-db";

export default {
  values: {
    "beos.document": (_, rows) => madeUpDocument(rows, "beo"),
  },
  routes: {
    "/api/beos": { queries: ["", "when=past", "when=all"] },
  },
} satisfies Samples;
