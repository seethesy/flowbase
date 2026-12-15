export const PLACEHOLDER_KEYS: string[];
export const ALLOWED_PATHS: string[];
export function isAllowedPath(file: string): boolean;
export function findKeys(text: string): { line: number; key: string }[];
export function checkFiles(files: string[], read: (file: string) => string): string[];
