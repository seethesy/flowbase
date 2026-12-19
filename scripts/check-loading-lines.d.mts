export const ALLOWED: { file: string; line?: RegExp; why: string }[];
export function isChecked(file: string): boolean;
export function findLoadingLines(file: string, text: string): string[];
export function checkFiles(files: string[], read: (file: string) => string): string[];
