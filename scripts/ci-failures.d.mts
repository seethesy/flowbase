// Types for scripts/ci-failures.mjs, so tests can import it.
export type Annotation = { path: string; start_line: number; annotation_level: string; title?: string | null; message?: string | null };
export type Failure = { where: string; test: string; error: string };
export type FailedJob = { name: string; step: string; failures: Failure[]; log?: string[] };
export function describeAnnotation(annotation: Annotation): Failure | null;
export function failuresFrom(annotations: Annotation[]): Failure[];
export function logErrors(log: string, max?: number): string[];
export function format(jobs: FailedJob[]): string;
export function triage(options: { repo: string; pr?: string; runId?: string }): FailedJob[];
