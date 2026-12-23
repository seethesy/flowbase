// Fetching a stored file (a signed storage link, as today) and saving a
// made file under its download name.
export async function fetchFile(url: string, signal?: AbortSignal): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch {
    signal?.throwIfAborted();
    throw new Error("The file could not be downloaded. Check your connection and try again.");
  }
  if (!response.ok) throw new Error("The file could not be downloaded. Reopen the page and try again.");
  return response.blob();
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser time to start the download before the link is released.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
