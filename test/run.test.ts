import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectPackageManager, joinArgs, resolveCommand, runDemo, type Output } from '../src/run.js';

function capture(): Output & { logs: string[]; warns: string[] } {
  const logs: string[] = [];
  const warns: string[] = [];
  return { logs, warns, log: (m) => logs.push(m), warn: (m) => warns.push(m) };
}

async function project(config: object = { apiEnvVar: 'MY_API_URL', port: 0 }, extra: Record<string, string> = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-run-'));
  await writeFile(path.join(dir, 'demo-mode.config.json'), JSON.stringify(config));
  await mkdir(path.join(dir, 'demo/GET'), { recursive: true });
  await writeFile(path.join(dir, 'demo/GET/example.json'), JSON.stringify({ hello: 'world' }));
  // The "app": fetches <API>/example and writes what it saw to out.json
  await writeFile(
    path.join(dir, 'app.mjs'),
    `import {writeFileSync} from 'node:fs';
const api = process.env.MY_API_URL ?? '';
let body = null;
if (api.startsWith('http://127.0.0.1')) body = await (await fetch(api + '/example')).json();
writeFileSync(process.argv[2], JSON.stringify({ api, body }));`,
  );
  for (const [n, c] of Object.entries(extra)) await writeFile(path.join(dir, n), c);
  return dir;
}

const read = async (f: string) => JSON.parse(await readFile(f, 'utf8')) as { api: string; body: unknown };

describe('runDemo', () => {
  it('starts the server, injects the env var into the child, and prints a short banner', async () => {
    const dir = await project();
    const out = capture();
    const outFile = path.join(dir, 'out.json');
    const code = await runDemo({ mode: 'run', cwd: dir, command: `node app.mjs "${outFile}"`, env: { PATH: process.env.PATH }, out });
    expect(code).toBe(0);
    const seen = await read(outFile);
    expect(seen.api).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api$/);
    expect(seen.body).toEqual({ hello: 'world' });
    expect(out.logs).toHaveLength(3);
    expect(out.logs[0]).toContain('Demo mode ON');
    expect(out.logs[1]).toContain('1 routes');
    expect(out.logs[2]).toContain('/__demo');
  });

  it('marks CI in the banner', async () => {
    const dir = await project();
    const out = capture();
    await runDemo({ mode: 'run', cwd: dir, command: `node app.mjs "${path.join(dir, 'o.json')}"`, env: { PATH: process.env.PATH, CI: 'true' }, out });
    expect(out.logs[0]).toContain('[CI]');
  });

  it('passes the child exit code through', async () => {
    const dir = await project();
    const code = await runDemo({ mode: 'run', cwd: dir, command: 'node -e "process.exit(7)"', env: { PATH: process.env.PATH }, out: capture() });
    expect(code).toBe(7);
  });

  it('skips demo mode and keeps the real address when one is set (process env)', async () => {
    const dir = await project();
    const out = capture();
    const outFile = path.join(dir, 'out.json');
    await runDemo({ mode: 'run', cwd: dir, command: `node app.mjs "${outFile}"`, env: { PATH: process.env.PATH, MY_API_URL: 'https://example.com' }, out });
    expect((await read(outFile)).api).toBe('https://example.com');
    expect(out.logs.join('\n')).toMatch(/skipped: MY_API_URL is already set \(environment\)/);
    expect(out.logs.join('\n')).not.toContain('Demo mode ON');
  });

  it('skips demo mode when the real address is in .env', async () => {
    const dir = await project({ apiEnvVar: 'MY_API_URL', port: 0 }, { '.env': 'MY_API_URL=https://example.com\n' });
    const out = capture();
    await runDemo({ mode: 'run', cwd: dir, command: `node app.mjs "${path.join(dir, 'o.json')}"`, env: { PATH: process.env.PATH }, out });
    expect(out.logs.join('\n')).toContain('(.env)');
  });

  it('--force overrides a real address', async () => {
    const dir = await project();
    const outFile = path.join(dir, 'out.json');
    await runDemo({ mode: 'run', cwd: dir, force: true, command: `node app.mjs "${outFile}"`, env: { PATH: process.env.PATH, MY_API_URL: 'https://example.com' }, out: capture() });
    expect((await read(outFile)).api).toMatch(/^http:\/\/127\.0\.0\.1/);
  });

  it('DEMO_MODE=off runs the app untouched', async () => {
    const dir = await project();
    const outFile = path.join(dir, 'out.json');
    const out = capture();
    await runDemo({ mode: 'run', cwd: dir, command: `node app.mjs "${outFile}"`, env: { PATH: process.env.PATH, DEMO_MODE: 'off' }, out });
    expect((await read(outFile)).api).toBe('');
    expect(out.logs.join('\n')).not.toContain('Demo mode ON');
  });

  it('NODE_ENV=production refuses, even with --force, and does not run the app', async () => {
    const dir = await project();
    const outFile = path.join(dir, 'out.json');
    for (const mode of ['run', 'start'] as const) {
      const out = capture();
      const code = await runDemo({ mode, cwd: dir, force: true, command: `node app.mjs "${outFile}"`, env: { PATH: process.env.PATH, NODE_ENV: 'production', DEMO_MODE: 'on' }, out });
      expect(code).toBe(1);
      expect(out.warns[0]).toMatch(/NODE_ENV=production[\s\S]*Why:[\s\S]*Fix:/);
    }
    expect(existsSync(outFile)).toBe(false);
  });

  it('prints how to create a file when an unregistered route is requested', async () => {
    const dir = await project();
    const out = capture();
    await writeFile(path.join(dir, 'app2.mjs'), `await fetch(process.env.MY_API_URL + '/users');`);
    await runDemo({ mode: 'run', cwd: dir, command: 'node app2.mjs', env: { PATH: process.env.PATH }, out });
    expect(out.warns.join('\n')).toContain('No sample for GET /api/users');
    expect(out.warns.join('\n')).toContain('demo/GET/users.json');
    expect(out.warns.join('\n')).toContain('npx demo-mode add GET /users');
  });

  it('warns when listening on a non-loopback host', async () => {
    const dir = await project();
    const out = capture();
    await runDemo({ mode: 'run', cwd: dir, host: '0.0.0.0', command: `node app.mjs "${path.join(dir, 'o.json')}"`, env: { PATH: process.env.PATH }, out });
    expect(out.warns.join('\n')).toContain('other devices on your network');
  });
});

describe('command helpers', () => {
  it('quotes args with spaces', () => {
    expect(joinArgs(['node', 'a b.js', '--x=1'])).toBe('node "a b.js" --x=1');
  });

  it('detects the package manager from lock files', async () => {
    const mk = async (f?: string) => {
      const d = await mkdtemp(path.join(os.tmpdir(), 'dm-pm-'));
      if (f) await writeFile(path.join(d, f), '');
      return d;
    };
    expect(detectPackageManager(await mk())).toBe('npm');
    expect(detectPackageManager(await mk('pnpm-lock.yaml'))).toBe('pnpm');
    expect(detectPackageManager(await mk('yarn.lock'))).toBe('yarn');
    expect(detectPackageManager(await mk('bun.lock'))).toBe('bun');
  });

  it('auto-detects the dev script (falls back to start) and respects an explicit command', async () => {
    const mk = async (scripts: object, lock?: string) => {
      const d = await mkdtemp(path.join(os.tmpdir(), 'dm-cmd-'));
      await writeFile(path.join(d, 'package.json'), JSON.stringify({ scripts }));
      if (lock) await writeFile(path.join(d, lock), '');
      return d;
    };
    expect(await resolveCommand(await mk({ dev: 'vite' }), undefined)).toBe('npm run dev');
    expect(await resolveCommand(await mk({ dev: 'vite' }, 'pnpm-lock.yaml'), undefined)).toBe('pnpm run dev');
    expect(await resolveCommand(await mk({ dev: 'vite' }, 'yarn.lock'), undefined)).toBe('yarn dev');
    expect(await resolveCommand(await mk({ start: 'node x' }), undefined)).toBe('npm run start');
    expect(await resolveCommand(await mk({}), 'my cmd')).toBe('my cmd');
    await expect(resolveCommand(await mk({}), undefined)).rejects.toThrow(/No command to run/);
  });
});

describe('cli (built)', () => {
  const cli = path.resolve('dist/cli.js');
  const sh = (args: string[], env: Record<string, string> = {}, cwd?: string) =>
    spawnSync(process.execPath, [cli, ...args], { cwd, env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8', timeout: 15000 });

  it('has been built (run `npm run build` first)', () => {
    expect(existsSync(cli)).toBe(true);
  });

  it('start with NODE_ENV=production exits non-zero, with and without --force', async () => {
    const dir = await project();
    for (const extra of [[], ['--force']]) {
      const r = sh(['start', ...extra], { NODE_ENV: 'production' }, dir);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('NODE_ENV=production');
      expect(r.stdout).not.toContain('Demo mode ON');
    }
  });

  it('explains a missing config in problem / why / fix form', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-nocfg-'));
    const r = sh(['start'], {}, dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Config file not found[\s\S]*Why:[\s\S]*Fix:[\s\S]*init/);
    expect(r.stderr).not.toContain('    at ');
  });

  it('validate and list work', async () => {
    const dir = await project();
    expect(sh(['validate'], {}, dir).stdout).toContain('1 routes');
    expect(sh(['list'], {}, dir).stdout).toContain('/api/example');
  });

  it('rejects unknown commands helpfully', () => {
    const r = sh(['nope']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Unknown command');
  });
});
