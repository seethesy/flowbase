export const ENTRY_DIR: string;
export const SKIP_LABEL: string;
export function isEntryFile(file: string): boolean;
export function needsEntry(files: string[]): boolean;
export function judge(
  files: { filename: string; status: string }[],
  labels: string[],
): { ok: boolean; message: string; entryFiles: string[] };
export function pullRequestFiles(repo: string, number: string, token: string): Promise<{ filename: string; status: string }[]>;
