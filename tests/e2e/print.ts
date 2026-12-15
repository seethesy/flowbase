import { expect, type Page } from "@playwright/test";

// Print checks. A PDF prints from a hidden frame loaded with a blob:
// URL; headless Chromium may not open a PDF in a frame, so the frame's window
// is replaced by one that records the print, and the test fires the load.

export async function stubPdfFramePrint(page: Page) {
  await page.addInitScript(() => {
    const own = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow")!;
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
      configurable: true,
      get(this: HTMLIFrameElement) {
        if (!this.classList.contains("print-pdf-frame")) return own.get!.call(this);
        const src = this.src;
        return { focus: () => undefined, print: () => { document.body.dataset.pdfPrinted = src; } };
      },
    });
  });
}

// The PDF's frame loads, and its print is what Print ran.
export async function expectPdfPrinted(page: Page) {
  const frame = page.locator("iframe.print-pdf-frame");
  await expect(frame).toHaveAttribute("src", /^blob:/);
  await frame.evaluate((el) => el.dispatchEvent(new Event("load")));
  await expect(page.locator("body")).toHaveAttribute("data-pdf-printed", /^blob:/);
}

// Any page (tab or window) the context opens from now on.
export function watchNewPages(page: Page) {
  const opened: string[] = [];
  page.context().on("page", (other) => opened.push(other.url()));
  return opened;
}
