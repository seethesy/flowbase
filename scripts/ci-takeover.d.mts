// Types for scripts/ci-takeover.mjs, so tests can import it.
export type TakenOverRun = {
  id: number;
  url: string;
  event: string;
  branch: string;
  tree: string;
  fork: boolean;
  workflow: string;
  whole: boolean;
  ciOk: string | null;
  finishedAt: string | null;
};
export const RECORD_PREFIX: string;
export const RECORD_DAYS: number;
export const WORKFLOW: string;
export function recordName(tree: string): string;
export function readCandidate(
  artifact: { name: string },
  run: {
    id: number;
    html_url: string;
    event: string;
    head_branch: string;
    path: string;
    repository: { full_name: string };
    head_repository: { full_name: string } | null;
  },
  jobs: { name: string; conclusion: string | null; completed_at?: string | null }[],
): TakenOverRun;
export function refusal(candidate: TakenOverRun, options: { tree: string; runId?: string | number; now?: number }): string | null;
export function takeOver(options: {
  tree: string;
  candidates: TakenOverRun[];
  runId?: string | number;
  now?: number;
}): { run: TakenOverRun | null; refused: { id: number; reason: string }[] };
