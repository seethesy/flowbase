import { describe, expect, it } from "vitest";
import {
  albumIdOf,
  checkEventContent,
  albumStatusCount,
  albumTotals,
  checkMediaFile,
  contentTypeName,
  contentUploadRequestSchema,
  eventAlbumId,
  filterByStatus,
  formatSeconds,
  MAX_MEDIA_BYTES,
  parseAlbumId,
  mediaProblem,
  sameAlbumName,
  sortAlbums,
} from "../../shared/content";

// The content library's shared rules.
const MB = 1024 * 1024;
const eventA = "71000000-0000-4000-8000-0000000000e1";
const folder = "71000000-0000-4000-8000-0000000000f1";

describe("content library", () => {
  it("names albums: General, an event's, a folder's", () => {
    expect(albumIdOf({ kind: "general" })).toBe("general");
    expect(eventAlbumId(eventA)).toBe(`event:${eventA}`);
    expect(parseAlbumId("general")).toEqual({ kind: "general" });
    expect(parseAlbumId(`event:${eventA}`)).toEqual({ kind: "event", id: eventA });
    expect(parseAlbumId(`folder:${folder}`)).toEqual({ kind: "folder", id: folder });
    expect(parseAlbumId("event:not-a-uuid")).toBeNull();
    expect(parseAlbumId("garage")).toBeNull();
  });

  it("orders albums General first, then events newest first, then folders", () => {
    const sorted = sortAlbums([
      { kind: "folder", name: "Team", date: null },
      { kind: "event", name: "Older", date: "2026-10-04" },
      { kind: "folder", name: "Food", date: null },
      { kind: "general", name: "General", date: null },
      { kind: "event", name: "Newer", date: "2026-11-22" },
    ]);
    expect(sorted.map((album) => album.name)).toEqual(["General", "Newer", "Older", "Food", "Team"]);
  });

  it("accepts a 150 MB video and refuses 250 MB or an unsupported file", () => {
    expect(checkMediaFile({ type: "video/mp4", size: 150 * MB })).toBeUndefined();
    expect(checkMediaFile({ type: "image/jpeg", size: MAX_MEDIA_BYTES })).toBeUndefined();
    expect(checkMediaFile({ type: "video/mp4", size: 250 * MB })).toBe("Files can be at most 200 MB.");
    expect(checkMediaFile({ type: "application/pdf", size: MB })).toMatch(/Only photos .* and videos/);
  });

  it("checks a file added to an event by its kind and by what the person may add", () => {
    const all = { mayAddFiles: true };
    const media = { mayAddFiles: false };
    expect(checkEventContent({ type: "application/pdf", size: 25 * MB }, all)).toBeUndefined();
    expect(checkEventContent({ type: "video/mp4", size: 150 * MB }, all)).toBeUndefined();
    expect(checkEventContent({ type: "application/pdf", size: 26 * MB }, all)).toBe("PDFs, Word and Excel files can be at most 25 MB.");
    expect(checkEventContent({ type: "image/png", size: 201 * MB }, all)).toBe("Files can be at most 200 MB.");
    expect(checkEventContent({ type: "application/zip", size: MB }, all)).toMatch(/PDFs, Word and Excel files can be added/);
    expect(checkEventContent({ type: "image/png", size: MB }, media)).toBeUndefined();
    expect(checkEventContent({ type: "application/pdf", size: MB }, media)).toMatch(/Only photos .* and videos/);
  });

  it("names what an event's item is", () => {
    expect(contentTypeName({ kind: "photo", contentType: "image/png" })).toBe("Photo");
    expect(contentTypeName({ kind: "video", contentType: "video/mp4" })).toBe("Video");
    expect(contentTypeName({ kind: "file", contentType: "application/pdf" })).toBe("PDF");
    expect(contentTypeName({ kind: "file", contentType: "application/msword" })).toBe("Word");
    expect(contentTypeName({ kind: "file", contentType: "application/vnd.ms-excel" })).toBe("Excel");
    expect(contentTypeName({ kind: "file", contentType: "image/webp" })).toBe("Image");
    expect(contentTypeName({ kind: "file", contentType: "text/plain" })).toBe("File");
  });

  it("checks the upload request's three pieces and the 200 MB limit", () => {
    const request = (size: number, type = "video/mp4") => ({
      album: "general",
      fileName: "clip.mp4",
      seconds: 24,
      variants: [
        { name: "thumb", contentType: "image/jpeg", size: 18_000 },
        { name: "display", contentType: "image/jpeg", size: 240_000 },
        { name: "original", contentType: type, size },
      ],
    });
    expect(contentUploadRequestSchema.safeParse(request(150 * MB)).success).toBe(true);
    expect(contentUploadRequestSchema.safeParse(request(250 * MB)).success).toBe(false);
    expect(contentUploadRequestSchema.safeParse(request(MB, "application/pdf")).success).toBe(false);
    expect(contentUploadRequestSchema.safeParse({ ...request(MB), variants: request(MB).variants.slice(0, 2) }).success).toBe(false);
    expect(contentUploadRequestSchema.safeParse({ ...request(MB), album: "nowhere" }).success).toBe(false);
  });

  it("filters by status and shows a video's length", () => {
    const items = [{ status: "new" as const }, { status: "ready_to_post" as const }, { status: "posted" as const }];
    expect(filterByStatus(items, "")).toHaveLength(3);
    expect(filterByStatus(items, "ready_to_post")).toEqual([{ status: "ready_to_post" }]);
    expect(formatSeconds(24)).toBe("0:24");
    expect(formatSeconds(65.4)).toBe("1:05");
    expect(formatSeconds(3600)).toBe("1:00:00");
  });

  it("counts what matches a filter, and the albums that hold it", () => {
    const albums = [
      { count: 41, readyCount: 5, postedCount: 30 },
      { count: 3, readyCount: 2, postedCount: 0 },
      { count: 4, readyCount: 0, postedCount: 4 },
      { count: 0, readyCount: 0, postedCount: 0 },
    ];
    expect(albumStatusCount(albums[0], "new")).toBe(6);
    expect(albumTotals(albums, "ready_to_post")).toEqual({ items: 7, albums: 2, of: 4 });
    expect(albumTotals(albums, "posted")).toEqual({ items: 34, albums: 2, of: 4 });
    expect(albumTotals(albums, "new")).toEqual({ items: 7, albums: 2, of: 4 });
    expect(albumTotals(albums, "")).toEqual({ items: 48, albums: 3, of: 4 });
  });

  it("names what stops a file, and compares album names without their capitals", () => {
    expect(mediaProblem({ type: "video/mp4", size: 250 * MB })).toBe("size");
    expect(mediaProblem({ type: "application/pdf", size: 250 * MB })).toBe("type");
    expect(mediaProblem({ type: "image/heic", size: MB })).toBeUndefined();
    expect(sameAlbumName(" team Dinner", "Team dinner ")).toBe(true);
    expect(sameAlbumName("Team", "Team dinner")).toBe(false);
  });
});
