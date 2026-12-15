import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The favicon and home-screen icons come from the business logo, and
// the app page links them.
const html = readFileSync("index.html", "utf8");

it("links the favicon and the touch icons, and every file exists", () => {
  for (const [rel, href] of [
    ["icon", "/favicon.ico"],
    ["icon", "/brand/icon-192.png"],
    ["apple-touch-icon", "/apple-touch-icon.png"],
  ]) {
    expect(html).toContain(`rel="${rel}"`);
    expect(html).toContain(`href="${href}"`);
    expect(existsSync(`public${href}`), href).toBe(true);
  }
  for (const file of ["brand/logo-64.png", "brand/logo-128.png", "brand/icon-512.png", "brand/events-by-dmv-cater-original.png"])
    expect(existsSync(`public/${file}`), file).toBe(true);
});

it("stores favicon.ico as an icon file holding 16, 32 and 48 px images", () => {
  const ico = readFileSync("public/favicon.ico");
  expect(ico.readUInt16LE(2)).toBe(1);
  const count = ico.readUInt16LE(4);
  expect(Array.from({ length: count }, (_, index) => ico.readUInt8(6 + index * 16))).toEqual([16, 32, 48]);
});
