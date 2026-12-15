// Claude Code PreToolUse hook (.claude/settings.json). Before a
// Bash command that runs `git push`, it runs `npm run verify` and blocks the
// push (exit 2, reason on stderr, which Claude Code shows the agent) when it
// fails. Playwright is left to CI: agents do not run it locally. A push that
// only merges `main` in is checked the same way. Deleting a remote branch is not checked.
// verify records a pass for HEAD, so a run the agent already did is not
// repeated here.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// `git push`, also as `git -C dir push` or after `cd x &&`; not `git push --delete`.
export function isPush(command) {
  if (typeof command !== "string") return false;
  return command
    .split(/&&|\|\||;|\||\n/)
    .some((part) => /^\s*(?:\(\s*)?(?:\w+=\S*\s+)*git\s+(?:(?:-C|-c)\s+\S+\s+|--?[\w-]+(?:=\S+)?\s+)*push\b/.test(part) && !/\s(?:--delete|-d)\b|\s:\S/.test(part));
}

const STEPS = [
  { name: "npm run verify", script: "scripts/verify.mjs" },
];

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let input = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    process.exit(0);
  }
  if (input.tool_name !== "Bash" || !isPush(input.tool_input?.command)) process.exit(0);
  const cwd = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  for (const step of STEPS) {
    const result = spawnSync(process.execPath, [step.script], { cwd, encoding: "utf8", env: { ...process.env, FORCE_COLOR: "0" } });
    if (result.status !== 0) {
      const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
      const failing = output.match(/^verify(?::e2e)? failed: (.+)$/m)?.[1] ?? output.match(/^✗ (.+?)(?: \(\d+s\))?$/m)?.[1] ?? "see output";
      process.stderr.write(`Push blocked: \`${step.name}\` failed (${failing}). Fix it and push again.\n\n${output}\n`);
      process.exit(2);
    }
  }
  process.exit(0);
}
