import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
let excalidrawFallbackFound = false;
export default defineConfig({
  plugins: [
    // Excalidraw fonts are served by us, not its default CDN. Each of
    // its font faces lists the CDN (esm.sh) as a source, and Chromium reports a
    // CSP violation for every listed source it may not load, even when an
    // earlier one works. So the build points that source at our own copy, and
    // fails if a new Excalidraw version no longer matches.
    {
      name: "excalidraw-local-fonts",
      apply: "build",
      transform(code, id) {
        if (!/@excalidraw[\\/]excalidraw[\\/]dist[\\/]prod[\\/]/.test(id) || !code.includes("https://esm.sh/")) return;
        const fallback = /("ASSETS_FALLBACK_URL",)`https:\/\/esm\.sh\/.*?\/dist\/prod\/`/;
        if (!fallback.test(code)) this.error(`Excalidraw's font fallback changed in ${id}; update vite.config.ts.`);
        excalidrawFallbackFound = true;
        return { code: code.replace(fallback, "$1`${window.location.origin}/excalidraw/`"), map: null };
      },
      generateBundle() {
        if (!excalidrawFallbackFound && [...this.getModuleIds()].some((id) => id.includes("@excalidraw")))
          this.error("Excalidraw's esm.sh font fallback was not found; update vite.config.ts.");
        const root = resolve("node_modules/@excalidraw/excalidraw/dist/prod/fonts");
        for (const path of readdirSync(root, { recursive: true, withFileTypes: true })) {
          if (!path.isFile()) continue;
          const absolute = resolve(path.parentPath, path.name);
          const relative = absolute.slice(root.length + 1).replaceAll("\\", "/");
          this.emitFile({ type: "asset", fileName: `excalidraw/fonts/${relative}`, source: readFileSync(absolute) });
        }
      },
    },
    react(),
    tailwindcss(),
    // Offline BEO access (ADR-18): the service worker keeps the app
    // itself available with no signal; the BEO data is saved in IndexedDB by
    // src/offline. API calls are never cached or answered by the worker.
    // New deployments: "prompt" keeps a new version waiting until
    // src/app/appUpdate.ts applies it (fresh load, next navigation or the
    // Reload notice), so unsaved edits are never lost to an automatic reload.
    // The app registers the worker itself (virtual:pwa-register in main.tsx).
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      manifest: false,
      workbox: {
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/auth\//],
        globPatterns: ["**/*.{js,css,html,woff,woff2,svg,png,ico}"],
        // The layout annotation editor (Excalidraw) and its diagram, locale and font
        // chunks are online-only (annotating needs the network), so they are not
        // precached; everything else the app needs is.
        globIgnores: [
          // The full-size logo source is kept in the repo, not precached.
          "brand/*-original.png",
          "excalidraw/**",
          "**/*Diagram-*.js",
          "**/[a-z][a-z]-[A-Z][A-Z]-*.js",
          "**/{cytoscape,cose-bilkent,katex,cynefin,percentages,subset-shared,swimlanes,image-blob-reduce,pica,timeline-definition,mermaid}*.js",
        ],
        maximumFileSizeToCacheInBytes: 3_000_000,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          // The page layout model shared with the Worker (layout schemas, the
          // page grid and its edits, page defaults), so the app chunk stays under
          // the 500 kB budget (batch: merge down and Page defaults took it past).
          if (/\/shared\/(layout|page-grid|page-grid-edit|page-defaults|card-presets|text-style|organizers|layout-palette)\.ts$/.test(id)) return "layout-model";
          // The two parts of the app that need nothing else of it: how it reads and saves
          // data, and its pages with their icons. A chunk takes along what its files
          // import, so only a file whose imports lead to no stylesheet and not back to
          // the app may be named here.
          if (/\/src\/(app\/useResource|services\/core)\.ts$/.test(id)) return "app-data";
          if (/\/src\/app\/navigation\.ts$/.test(id)) return "navigation";
          if (!id.includes("node_modules")) return;
          if (/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom)\//.test(id)) return "react-runtime";
          if (id.includes("prosemirror") || id.includes("@tiptap/pm")) return "editor-engine";
          if (id.includes("@tiptap")) return "editor";
          if (id.includes("recharts") || /node_modules\/d3-|node_modules\/(victory-vendor|internmap|decimal.js-light|react-smooth)\//.test(id)) return "charts";
          if (id.includes("@sentry")) return "observability";
          if (id.includes("@supabase")) return "auth";
          // Table and query libraries, so the app chunk stays under the 500 kB budget.
          if (id.includes("@tanstack")) return "tanstack";
          // Validation schemas (shared with the Worker), for the same reason.
          if (/node_modules\/zod\//.test(id)) return "zod";
          // The offline store's IndexedDB library (batch: the app chunk had
          // reached the budget).
          if (/node_modules\/dexie\//.test(id)) return "offline-db";
          // Class-name helpers behind every Button (batch: the filter
          // row took the app chunk past the budget again).
          if (/node_modules\/(tailwind-merge|clsx|class-variance-authority)\//.test(id)) return "class-names";
          // The dialog library behind every dialog and popup (Radix, and the scroll
          // lock it brings), for the same reason.
          if (id.includes("@radix-ui")) return "dialogs";
        },
      },
    },
  },
  server: { proxy: { "/api": "http://127.0.0.1:8787" } },
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts?(x)"],
    exclude: ["tests/worker/**", "tests/db/**"],
    // The files of one worker process share its page and its modules
    // (docs/development.md, "Frontend tests share an environment").
    isolate: false,
  },
});
