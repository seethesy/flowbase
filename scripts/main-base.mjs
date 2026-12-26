// The commit of `main` that a check compares this checkout with, for the checks
// that ask what a branch changed since it left `main`
// (scripts/check-migration-order.mjs, scripts/check-import-cycles.mjs,
// tests/settings/live-edit-keys.test.ts):
//   a branch, or the merge commit CI makes of a pull request: the newest commit
//     of `main` it holds
//   `main` itself: the commit before its last merge (its first parent), because
//     compared with itself nothing would ever differ
//
// It needs `main` and its history, so a CI job that asks checks out with
// `fetch-depth: 0`. In GitHub Actions a missing `main` is an error: a check that
// compares nothing must not pass there. Anywhere else (a production deploy, a
// copy without git) the check says so and goes on.
import { execFileSync } from "node:child_process";

const git = (args, cwd) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 }).trim();

const attempt = (args, cwd) => {
  try {
    return git(args, cwd);
  } catch {
    return null;
  }
};

// `main` as this checkout knows it: `origin/main`, else a local `main`, else null.
export function mainRef(cwd = ".") {
  return ["origin/main", "main"].find((ref) => attempt(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd)) ?? null;
}

// { commit, where } or { missing }: the commit, and in words what it is or what
// this checkout lacks.
export function findMainBase(cwd = ".") {
  const ref = mainRef(cwd);
  if (!ref) return { missing: "this checkout has no main branch (neither origin/main nor main)" };
  const base = attempt(["merge-base", "HEAD", ref], cwd);
  if (!base) return { missing: `this checkout does not hold the history back to where it left ${ref}` };
  if (base !== attempt(["rev-parse", "HEAD"], cwd)) return { commit: base, where: `where the branch left ${ref}` };
  const before = attempt(["rev-parse", "--verify", "--quiet", "HEAD^1"], cwd);
  if (!before) return { missing: `HEAD is on ${ref}, and this checkout does not hold the commit before it` };
  return { commit: before, where: `the commit before this one on ${ref}` };
}

// The commit to compare with; `check` names the check in what it prints. Null
// when there is none, after saying so; in GitHub Actions that throws instead.
export function mainBase(check, { cwd = ".", env = process.env, log = console.log } = {}) {
  const found = findMainBase(cwd);
  if (found.commit) {
    log(`${check}: compared with ${found.commit.slice(0, 12)}, ${found.where}`);
    return found.commit;
  }
  if (env.GITHUB_ACTIONS)
    throw new Error(`${check}: nothing to compare with: ${found.missing}. Check out the full history (fetch-depth: 0 in the job's actions/checkout step).`);
  log(`${check}: not compared with main: ${found.missing}`);
  return null;
}

// A file as it is in a commit.
export const fileAt = (commit, path, cwd = ".") => git(["show", `${commit}:${path}`], cwd);
