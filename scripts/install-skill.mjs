#!/usr/bin/env node
// Installs the /nobackend skill as a standalone skill folder, so the command is
// exactly /nobackend (plugin skills would be namespaced as /plugin:skill).
//
//   node scripts/install-skill.mjs            -> ~/.claude/skills/nobackend
//   node scripts/install-skill.mjs --project  -> ./.claude/skills/nobackend
//   node scripts/install-skill.mjs --dir <skills-dir>
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dirIdx = args.indexOf('--dir');

let skillsDir = path.join(os.homedir(), '.claude', 'skills');
if (args.includes('--project')) skillsDir = path.join(process.cwd(), '.claude', 'skills');
if (dirIdx !== -1) {
  if (!args[dirIdx + 1]) {
    console.error('✗ --dir needs a folder path');
    process.exit(1);
  }
  skillsDir = path.resolve(args[dirIdx + 1]);
}

const cli = path.join(repo, 'dist', 'cli.js');
if (!existsSync(cli)) {
  console.error(`✗ ${cli} does not exist\n  Why: the CLI is not built yet.\n  Fix: run "npm ci && npm run build" in ${repo}, then run this again.`);
  process.exit(1);
}

const target = path.join(skillsDir, 'nobackend');
rmSync(target, { recursive: true, force: true });
mkdirSync(skillsDir, { recursive: true });
cpSync(path.join(repo, 'skills', 'nobackend'), target, { recursive: true });
writeFileSync(path.join(target, 'cli-path.txt'), cli + '\n');

console.log(`✓ Installed the skill to ${target}`);
console.log(`  CLI: ${cli}`);
console.log('  Open Claude Code in your project and type /nobackend (run /reload-skills if it is not listed).');
