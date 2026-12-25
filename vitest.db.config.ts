import { readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { dbTestWorkers } from "./tests/db/test-database";

// Files run in parallel, each worker on its own copy of the test database
// (tests/db/global-setup.ts, worker-database.ts). DB_TEST_WORKERS=1 runs them
// one at a time on DATABASE_URL's database, as before.
const workers = dbTestWorkers(process.env, availableParallelism());
process.env.DB_TEST_WORKERS = String(workers);

export default defineConfig({
  // A PDF font loads as bytes, as in the Worker (the Data rule in
  // wrangler.jsonc); Vite alone would answer its address.
  plugins: [{
    name: "font-bytes",
    enforce: "pre",
    load: async (id) => id.endsWith(".woff")
      ? `export default Uint8Array.from(atob("${(await readFile(id)).toString("base64")}"), (char) => char.charCodeAt(0)).buffer;`
      : undefined,
  }],
  test: {
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    fileParallelism: workers > 1,
    maxWorkers: workers,
    // Drops and re-creates the schemas, then migrates once.
    globalSetup: ["./tests/db/global-setup.ts"],
    setupFiles: ["./tests/db/worker-database.ts", "./tests/db/read-only-gets.setup.ts"],
    // Postgres notices and request logs from passing tests filled ~60,000 log
    // lines per CI job; a failing test still prints its output.
    silent: "passed-only",
  },
});
