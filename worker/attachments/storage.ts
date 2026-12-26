import type { Bindings } from "../bindings";
import { ApiError } from "../hono";
import { contentDisposition, downloadFileName, type FileOpenMode } from "../../shared/file-names";
import { linkSigned } from "./link-count";
import { encodePath, presignUrl } from "./presign";
import { supabaseStorageTarget } from "./s3";

// Signed URLs for the Supabase Storage files bucket.
// Without the endpoint, region, bucket and key pair the attachment routes
// answer 503.
export function fileStorage(env: Partial<Bindings>) {
  const target = supabaseStorageTarget(env);
  if (!target)
    throw new ApiError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "File storage is not configured.",
    );
  const { bucket, region, accessKeyId, secretAccessKey } = target;
  const endpoint = new URL(target.endpoint);
  const host = endpoint.host;
  // The path before "/<bucket>/<key>", e.g. "/storage/v1/s3".
  const basePath = endpoint.pathname.replace(/\/+$/, "");
  const sign = (
    method: "GET" | "PUT",
    key: string,
    expiresIn: number,
    now: Date,
    headers?: Record<string, string>,
    query?: Record<string, string>,
  ) => {
    linkSigned();
    return presignUrl({
      method,
      host,
      path: encodePath(`${basePath}/${bucket}/${key}`),
      region,
      accessKeyId,
      secretAccessKey,
      expiresIn,
      now,
      headers,
      query,
    });
  };
  return {
    // The browser must send exactly this type and length, so a ticket can't be
    // reused for a different or larger file.
    uploadUrl: (
      key: string,
      contentType: string,
      size: number,
      expiresIn: number,
      now: Date,
    ) =>
      sign("PUT", key, expiresIn, now, {
        "content-length": String(size),
        "content-type": contentType,
      }),
    // A signed link on the storage origin ignores the page's
    // <a download="name">, so the link itself carries the response headers:
    // "attachment" with the file's real name for a Download, "inline" (same
    // name) to open it in the browser. Without a file the object is served as
    // stored (photos shown in <img>, files fetched by the browser).
    downloadUrl: (
      key: string,
      expiresIn: number,
      now: Date,
      file?: { fileName: string; contentType: string; mode: FileOpenMode },
    ) =>
      sign("GET", key, expiresIn, now, undefined, file ? {
        "response-content-disposition": contentDisposition(file.mode, downloadFileName(file.fileName, file.contentType)),
        "response-content-type": file.contentType,
      } : undefined),
  };
}
