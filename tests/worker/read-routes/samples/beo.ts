import { madeUpDocument } from "../documents";
import type { Samples } from "../stand-in-db";

export default {
  values: {
    "beos.document": (_, rows) => madeUpDocument(rows, "beo"),
  },
} satisfies Samples;
