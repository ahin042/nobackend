#!/usr/bin/env node
// Finds the demo-mode CLI and runs it with the same arguments. The skill never
// re-implements the CLI; it only locates it.
//
// Lookup order:
//   1. $NOBACKEND_CLI                     (explicit path to dist/cli.js)
//   2. cli-path.txt next to the skill     (written by scripts/install-skill.mjs)
//   3. ./node_modules/.bin/demo-mode      (project-local install)
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const skillDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findCli() {
  const candidates = [];
  if (process.env.NOBACKEND_CLI) candidates.push(process.env.NOBACKEND_CLI);
  const pointer = path.join(skillDir, 'cli-path.txt');
  if (existsSync(pointer)) candidates.push(readFileSync(pointer, 'utf8').trim());
  const bin = process.platform === 'win32' ? 'demo-mode.cmd' : 'demo-mode';
  candidates.push(path.join(process.cwd(), 'node_modules', '.bin', bin));
  return candidates.find((c) => c && existsSync(c));
}

const cli = findCli();
if (!cli) {
  console.error(
    [
      '✗ The demo-mode CLI was not found',
      '  Why: the skill was not installed with install-skill.mjs, and this project has no local demo-mode.',
      '  Fix: from the nobackend repo run "npm ci && npm run build && node scripts/install-skill.mjs",',
      '       or set NOBACKEND_CLI to the path of dist/cli.js.',
    ].join('\n'),
  );
  process.exit(127);
}

const isJs = cli.endsWith('.js') || cli.endsWith('.mjs');
const child = isJs
  ? spawn(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit' })
  : spawn(cli, process.argv.slice(2), { stdio: 'inherit', shell: process.platform === 'win32' });

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
child.on('error', (err) => {
  console.error(`✗ Could not start ${cli}: ${err.message}`);
  process.exit(1);
});
