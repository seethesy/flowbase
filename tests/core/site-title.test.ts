// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The browser tab says "Ace CRM" on every page (the app sets no
// per-page title), and the public privacy and terms pages use the same name.
const titleOf = (file: string) => /<title>([^<]*)<\/title>/.exec(readFileSync(file, "utf8"))?.[1];

it("titles the app Ace CRM, with a description that doesn't say Flowbase", () => {
  const html = readFileSync("index.html", "utf8");
  expect(titleOf("index.html")).toBe("Ace CRM");
  expect(html).toContain('<meta name="description" content="Ace CRM: event and catering operations."/>');
  expect(html).not.toMatch(/Flowbase|fictional demo/);
});

it("titles the privacy and terms pages Ace CRM, and keeps the inquiry page's title", () => {
  expect(titleOf("public/privacy.html")).toBe("Ace CRM privacy policy");
  expect(titleOf("public/terms.html")).toBe("Ace CRM terms of service");
  expect(titleOf("public/inquiry.html")).toBe("Catering inquiry");
});

it("never sets a per-page title in the app", () => {
  const sources = ["src/main.tsx", "src/app/router.tsx"].map((file) => readFileSync(file, "utf8")).join("\n");
  expect(sources).not.toContain("document.title");
});
