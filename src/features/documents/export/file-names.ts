// Download names. "<Event title> - Proposal v<n>.docx|pdf" and
// "<Event title> - BEO.docx|pdf", with characters Windows, macOS and browsers
// refuse in file names removed.
export type ExportFormat = "docx" | "pdf";

const reserved = new Set('<>:"/\\|?*');
export const safeFileName = (name: string) =>
  Array.from(name)
    // Control characters and the ones file systems reserve.
    .filter((char) => char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127 && !reserved.has(char))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    // Windows drops trailing dots and spaces.
    .replace(/[. ]+$/, "")
    .slice(0, 150) || "Untitled";

export const proposalFileName = (eventTitle: string, version: number | null, format: ExportFormat) =>
  `${safeFileName(`${eventTitle} - Proposal${version ? ` v${version}` : ""}`)}.${format}`;

export const beoFileName = (eventTitle: string, format: ExportFormat) =>
  `${safeFileName(`${eventTitle} - BEO`)}.${format}`;
