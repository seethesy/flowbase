// Types for scripts/check-import-cycles.mjs, so tests can import it.
export type FileImports = {
  imports: { spec: string; line: number; late: boolean; names: string[] }[];
  passes: Map<string, { spec: string; name: string }>;
  stars: string[];
  values: Set<string>;
  types: Set<string>;
};
export type Graph = {
  files: Map<string, FileImports>;
  links: Map<string, Map<string, { to: string; line: number; late: boolean; names: string[] }>>;
};
export function isCode(file: string): boolean;
export function readImports(file: string, text: string): FileImports;
export function resolveImport(from: string, spec: string, has: (file: string) => boolean): string | null;
export function readGraph(files: Map<string, string>): Graph;
export function definedIn(graph: Graph, file: string, name: string): { file: string; type: boolean } | null;
export function circleGroups(files: string[], next: (file: string) => Iterable<string>): string[][];
export function circlesOutsideWorker(graph: Graph): string[];
export function newWorkerCircles(head: Graph, base: Graph, renames?: Map<string, string>): string[];
