// The name a stored file is saved or opened under. Signed storage links
// are on another origin, so the browser ignores <a download="…">; the link carries
// a Content-Disposition instead, built here.

// "download" saves the file; "view" opens it in the browser's tab or viewer.
export type FileOpenMode = "download" | "view";

const extensionOf: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-excel": "xls",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "text/csv": "csv",
};
// Extensions that already name a type correctly.
const sameType: Record<string, string[]> = { jpg: ["jpg", "jpeg"] };

// Characters Windows, macOS and browsers refuse in a file name.
const reserved = new Set('<>:"/\\|?*');

// The stored name made safe to save: reserved and control characters become
// "_", whitespace is collapsed, and the extension always matches the type (added
// when missing or different, e.g. a PDF stored as "proposal" saves as
// "proposal.pdf"). An unknown type keeps the name's own extension.
export function downloadFileName(name: string, contentType: string) {
  const cleaned = Array.from(name.normalize("NFC"))
    .map((char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 || reserved.has(char) ? "_" : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 150);
  const wanted = extensionOf[contentType.split(";")[0].trim().toLowerCase()];
  const dot = cleaned.lastIndexOf(".");
  const base = dot > 0 ? cleaned.slice(0, dot) : cleaned;
  const current = dot > 0 ? cleaned.slice(dot + 1).toLowerCase() : "";
  if (!wanted) return cleaned || "file";
  if ((sameType[wanted] ?? [wanted]).includes(current)) return cleaned;
  // A known file extension of another type is replaced ("menu.docx" stored as a
  // PDF saves as "menu.pdf"); anything else after a dot is part of the name.
  const known = Object.values(extensionOf).includes(current) || current === "jpeg";
  return `${(known ? base : cleaned) || "file"}.${wanted}`;
}

// RFC 3986 percent-encoding, for RFC 5987's filename*.
const encodeRfc5987 = (value: string) =>
  encodeURIComponent(value).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

// `attachment` or `inline` with both forms of the name: a plain ASCII fallback
// (accents and other characters become "_", quotes and backslashes too) and the
// exact UTF-8 name in filename*, which current browsers prefer.
export function contentDisposition(mode: FileOpenMode, fileName: string) {
  const ascii = Array.from(fileName)
    .map((char) => (char.charCodeAt(0) > 126 || char === '"' || char === "\\" ? "_" : char))
    .join("");
  return `${mode === "download" ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(fileName)}`;
}

// A readable name for a file Flowbase made: "<Event title> - Proposal
// v3.pdf", "<Event title> - BEO.docx".
export const generatedFileName = (eventTitle: string, label: string, contentType: string) =>
  downloadFileName(`${eventTitle.trim() || "Untitled"} - ${label}`, contentType);
