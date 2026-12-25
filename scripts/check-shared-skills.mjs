// Run in the project root. No token, network, package install or source checkout.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';

const source = 'seethesy/agent-skills';
const lock = '.agents/shared-skills.json';
function checkSharedSkills() {
  const manifest = JSON.parse(readFileSync(lock, 'utf8'));
  const roots = new Set(['docs/agent-guides']);
  const allowed = /^([.]agents\/skills\/[a-z0-9-]+|docs\/agent-guides)\//;
  if (!manifest['.agents/skills/create-skill/SKILL.md'])
    throw new Error('Missing skill index');
  for (const [name, expected] of Object.entries(manifest)) {
    const match = name.match(allowed);
    if (!match || name.includes('..') || !lstatSync(name).isFile())
      throw new Error(name);
    roots.add(match[1]);
    const hash = createHash('sha256').update(readFileSync(name)).digest('hex');
    if (hash !== expected) throw new Error(name);
  }
  for (const root of roots) {
    if (!lstatSync(root).isDirectory()) throw new Error(root);
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      const path = root + '/' + file.replaceAll('\\', '/');
      if (path.includes('/__pycache__/') || path.endsWith('/.DS_Store')) continue;
      if (!lstatSync(path).isDirectory() && !Object.hasOwn(manifest, path))
        throw new Error(path);
    }
  }
  if (readlinkSync('.claude/skills') !== '../.agents/skills')
    throw new Error('Claude skill link');
}
try {
  checkSharedSkills();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error('Shared skill drift: ' + message + '. Edit ' + source + ' and sync the project copy.');
  process.exitCode = 1;
}
