import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build } from "vite";

// Builds the gallery page (main.tsx) into a temporary folder and returns it.
export async function buildGallery(base: string): Promise<string> {
  const outDir = await mkdtemp(join(tmpdir(), "report-gallery-"));
  await build({
    configFile: false, root: resolve("tests/e2e/gallery"), base, logLevel: "error",
    plugins: [react(), tailwindcss()],
    build: { outDir, emptyOutDir: false, chunkSizeWarningLimit: 4_000 },
  });
  return outDir;
}
