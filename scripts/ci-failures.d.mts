// Types for scripts/ci-failures.mjs, so tests can import it.
export type Annotation = { path: string; start_line: number; annotation_level: string; title?: string | null; message?: string | null };
export type Failure = { where: string; test: string; error: string };
export type FailedJob = { name: string; step: string; failures: Failure[]; log?: string[]; secondLook?: boolean };
export type ApiJob = { id?: number; run_id?: number; name: string; conclusion: string | null; steps?: { name: string; conclusion: string | null }[] };
export function timeLimit(annotations: Annotation[]): string | null;
export function describeAnnotation(annotation: Annotation): Failure | null;
export function failuresFrom(annotations: Annotation[]): Failure[];
export function logErrors(log: string, max?: number): string[];
export function describeJob(job: ApiJob, annotations: Annotation[]): (FailedJob & { limit: string | null }) | null;
export function format(jobs: FailedJob[]): string;
export function triageJobs(jobs: ApiJob[], options: { annotationsOf: (job: ApiJob) => Annotation[]; logOf?: (job: ApiJob) => string }): FailedJob[];
export function triage(options: { repo: string; pr?: string; runId?: string }): FailedJob[];
