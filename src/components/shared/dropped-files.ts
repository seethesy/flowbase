// The files in a drop, folders included, and what of a folder is worth uploading.

export type DroppedFolder = { name: string; files: File[] };

// The files a computer keeps in a folder for itself; nobody chose them.
const systemFile = (name: string) => name.startsWith(".") || /^(thumbs\.db|desktop\.ini)$/i.test(name);
export const realFiles = (files: readonly File[]) => files.filter((file) => !systemFile(file.name));

const fileOf = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject));

async function filesIn(folder: FileSystemDirectoryEntry): Promise<File[]> {
  const reader = folder.createReader();
  const entries: FileSystemEntry[] = [];
  // readEntries hands a long folder over in batches; an empty one ends it.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    entries.push(...batch);
  }
  const files: File[] = [];
  for (const entry of entries) {
    if (entry.isDirectory) files.push(...(await filesIn(entry as FileSystemDirectoryEntry)));
    else files.push(await fileOf(entry as FileSystemFileEntry));
  }
  return realFiles(files);
}

// Call it inside the drop event: the entries can only be read from it then.
export async function droppedFiles(transfer: DataTransfer): Promise<{ files: File[]; folders: DroppedFolder[] }> {
  const folders = [...transfer.items]
    .map((item) => (item.kind === "file" ? item.webkitGetAsEntry?.() : null))
    .filter((entry): entry is FileSystemDirectoryEntry => Boolean(entry?.isDirectory));
  if (!folders.length) return { files: [...transfer.files], folders: [] };
  // A folder is in transfer.files too, as an empty file of its name.
  const names = new Set(folders.map((folder) => folder.name));
  const loose = [...transfer.files].filter((file) => !(names.has(file.name) && !file.type));
  return { files: loose, folders: await Promise.all(folders.map(async (folder) => ({ name: folder.name, files: await filesIn(folder) }))) };
}

// Whether this browser can pick a whole folder. Phones and tablets say they can
// and then offer single files, so a touch-first device gets file picking only.
export const folderPickSupported = () =>
  typeof document !== "undefined" && "webkitdirectory" in document.createElement("input")
  && !window.matchMedia?.("(hover: none) and (pointer: coarse)").matches;
