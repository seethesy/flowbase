// A stored file's signed link lasts a few minutes. Treat one as expired
// slightly early, so it can't lapse between the click and the download starting.
const EXPIRY_MARGIN_MS = 10_000;
export const linkExpired = (file: { urlsExpireAt?: string | null }) =>
  Boolean(file.urlsExpireAt) && Date.parse(file.urlsExpireAt!) - EXPIRY_MARGIN_MS <= Date.now();

export const FILE_UNAVAILABLE = "This file is no longer available.";

// Opens a file in a new tab through a link that has to be fetched first. The tab
// is opened during the click so the browser doesn't block it as a pop-up, then
// sent to the fresh link, or closed if there is none.
export async function openFreshLink(fetchLink: () => Promise<string | null | undefined>) {
  const tab = window.open("", "_blank");
  try {
    const url = await fetchLink();
    if (!url) throw new Error(FILE_UNAVAILABLE);
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else window.open(url, "_blank", "noopener,noreferrer");
  } catch (cause) {
    tab?.close();
    throw cause;
  }
}

// Saves the file behind a link that is signed as a download.
export function saveLink(url: string, fileName: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noreferrer";
  link.click();
}
