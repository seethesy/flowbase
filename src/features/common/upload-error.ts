import { useCopy } from "../../app/copy";
import { STORAGE_UNREACHABLE, StorageUnreachableError } from "../../services/attachments";

// A file that never reached storage shows the editable storage message
// instead of the browser's raw "Failed to fetch"; any other
// failure shows its own message.
export function useUploadError() {
  const unreachable = useCopy("documents.upload.storage-unreachable", STORAGE_UNREACHABLE);
  return (cause: unknown) =>
    cause instanceof StorageUnreachableError ? unreachable : cause instanceof Error ? cause.message : String(cause);
}
