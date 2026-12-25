import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// A git repository in a temporary folder, for the tests of scripts that read history.
export class ThrowawayRepo {
  readonly dir: string;
  constructor({ clone, copy }: { clone?: { of: ThrowawayRepo; args: string[] }; copy?: ThrowawayRepo } = {}) {
    this.dir = mkdtempSync(join(tmpdir(), "flowbase-repo-"));
    if (copy) cpSync(copy.dir, this.dir, { recursive: true });
    else if (clone) execFileSync("git", ["clone", "-q", ...clone.args, `file://${clone.of.dir}`, this.dir], { stdio: "pipe" });
    else this.git("init", "-q", "-b", "main");
    if (!copy) appendFileSync(join(this.dir, ".git/config"), "[user]\n\tname = Test\n\temail = test@example.com\n[commit]\n\tgpgsign = false\n[core]\n\tautocrlf = false\n");
  }
  git(...args: string[]) {
    return execFileSync("git", args, { cwd: this.dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  }
  write(files: Record<string, string | null>) {
    for (const [path, text] of Object.entries(files)) {
      const full = join(this.dir, path);
      mkdirSync(dirname(full), { recursive: true });
      if (text === null) rmSync(full);
      else writeFileSync(full, text);
    }
  }
  commit(message: string, files: Record<string, string | null> = {}) {
    this.write(files);
    this.git("add", "-A");
    this.git("commit", "-q", "--allow-empty", "-m", message);
    return this.git("rev-parse", "HEAD");
  }
  remove() {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
