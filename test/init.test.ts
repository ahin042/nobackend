import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DemoError } from '../src/errors.js';
import { addRoute, detectFramework, runInit } from '../src/init.js';

const quiet = { log: () => {}, warn: () => {} };

async function proj(pkg?: object): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-init-'));
  if (pkg) await writeFile(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2));
  return dir;
}
const json = async (f: string) => JSON.parse(await readFile(f, 'utf8'));

describe('detectFramework', () => {
  it.each([
    [{ devDependencies: { vite: '^5' } }, 'vite'],
    [{ dependencies: { next: '14' } }, 'next'],
    [{ dependencies: { 'react-scripts': '5' } }, 'cra'],
    [{ dependencies: { expo: '50' } }, 'expo'],
    [{ dependencies: { express: '4' } }, 'unknown'],
    [{ dependencies: { next: '14', vite: '5' } }, 'next'],
  ])('%j -> %s', (pkg, fw) => {
    expect(detectFramework(pkg)).toBe(fw);
  });
});

describe('runInit', () => {
  it.each([
    [{ devDependencies: { vite: '5' } }, 'VITE_API_URL'],
    [{ dependencies: { next: '14' } }, 'NEXT_PUBLIC_API_URL'],
    [{ dependencies: { 'react-scripts': '5' } }, 'REACT_APP_API_URL'],
    [{ dependencies: { expo: '50' } }, 'EXPO_PUBLIC_API_URL'],
    [{ name: 'x' }, 'API_URL'],
  ])('suggests the right env var for %j', async (pkg, envVar) => {
    const dir = await proj(pkg);
    await runInit({ cwd: dir, yes: true, out: quiet });
    expect(await json(path.join(dir, 'demo-mode.config.json'))).toEqual({ apiEnvVar: envVar });
  });

  it('creates config, demo/ and example.json, and adds dev:demo with --yes', async () => {
    const dir = await proj({ devDependencies: { vite: '5' }, scripts: { dev: 'vite --open' } });
    const r = await runInit({ cwd: dir, yes: true, out: quiet });
    expect(r.created).toEqual(['demo-mode.config.json', 'demo/example.json']);
    expect(r.scriptAdded).toBe(true);
    expect((await json(path.join(dir, 'package.json'))).scripts['dev:demo']).toBe('demo-mode run -- vite --open');
    expect((await json(path.join(dir, 'demo/example.json'))).routes[0].path).toBe('/example');
  });

  it('asks before touching package.json, and respects "no"', async () => {
    const dir = await proj({ scripts: { dev: 'vite' } });
    const questions: string[] = [];
    const r = await runInit({ cwd: dir, ask: async (q) => (questions.push(q), false), out: quiet });
    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain('demo-mode run -- vite');
    expect(r.scriptAdded).toBe(false);
    expect((await json(path.join(dir, 'package.json'))).scripts['dev:demo']).toBeUndefined();
  });

  it('never overwrites existing files and says so', async () => {
    const dir = await proj({ scripts: { dev: 'vite', 'dev:demo': 'custom' } });
    await writeFile(path.join(dir, 'demo-mode.config.json'), '{"apiEnvVar":"MINE"}');
    await mkdir(path.join(dir, 'demo'));
    await writeFile(path.join(dir, 'demo/example.json'), '{"routes":[]}');
    const logs: string[] = [];
    const r = await runInit({ cwd: dir, yes: true, out: { log: (m) => logs.push(m), warn: () => {} } });
    expect(r.created).toEqual([]);
    expect(r.existing).toEqual(['demo-mode.config.json', 'demo/example.json']);
    expect(await json(path.join(dir, 'demo-mode.config.json'))).toEqual({ apiEnvVar: 'MINE' });
    expect(await readFile(path.join(dir, 'demo/example.json'), 'utf8')).toBe('{"routes":[]}');
    expect((await json(path.join(dir, 'package.json'))).scripts['dev:demo']).toBe('custom');
    expect(logs.join('\n')).toContain('already exists');
  });

  it('keeps the package.json indentation and other fields', async () => {
    const dir = await proj();
    await writeFile(path.join(dir, 'package.json'), '{\n    "name": "x",\n    "scripts": { "dev": "vite" }\n}\n');
    await runInit({ cwd: dir, yes: true, out: quiet });
    const text = await readFile(path.join(dir, 'package.json'), 'utf8');
    expect(text).toContain('\n    "name": "x"');
    expect(JSON.parse(text).name).toBe('x');
  });

  it('skips the script when there is no dev/start script, and without package.json', async () => {
    const dir = await proj({ name: 'x' });
    expect((await runInit({ cwd: dir, yes: true, out: quiet })).scriptAdded).toBe(false);
    const empty = await proj();
    const r = await runInit({ cwd: empty, yes: true, out: quiet });
    expect(r.created).toHaveLength(2);
    expect(existsSync(path.join(empty, 'package.json'))).toBe(false);
  });

  it('skipScripts leaves package.json alone', async () => {
    const dir = await proj({ scripts: { dev: 'vite' } });
    const r = await runInit({ cwd: dir, yes: true, skipScripts: true, out: quiet });
    expect(r.scriptAdded).toBe(false);
  });
});

describe('addRoute', () => {
  it('creates an empty file at the right place, with [id] for variables', async () => {
    const dir = await proj();
    expect(await addRoute(dir, undefined, 'get', '/users')).toEqual({ file: 'demo/GET/users.json', created: true });
    expect((await addRoute(dir, undefined, 'POST', '/books/:id/reviews')).file).toBe('demo/POST/books/[id]/reviews.json');
    expect(await readFile(path.join(dir, 'demo/GET/users.json'), 'utf8')).toBe('{}\n');
  });

  it('does not overwrite', async () => {
    const dir = await proj();
    await addRoute(dir, undefined, 'GET', '/users');
    await writeFile(path.join(dir, 'demo/GET/users.json'), '[1]');
    expect((await addRoute(dir, undefined, 'GET', '/users')).created).toBe(false);
    expect(await readFile(path.join(dir, 'demo/GET/users.json'), 'utf8')).toBe('[1]');
  });

  it('uses fixturesDir from the config', async () => {
    const dir = await proj();
    await writeFile(path.join(dir, 'demo-mode.config.json'), '{"fixturesDir":"samples"}');
    expect((await addRoute(dir, undefined, 'GET', '/a')).file).toBe('samples/GET/a.json');
  });

  it('rejects bad input with a fix', async () => {
    const dir = await proj();
    await expect(addRoute(dir, undefined, 'FETCH', '/a')).rejects.toBeInstanceOf(DemoError);
    await expect(addRoute(dir, undefined, 'GET', 'a')).rejects.toThrow(/must start with/);
  });
});

describe('built CLI: init -> add -> validate', () => {
  const cli = path.resolve('dist/cli.js');
  const sh = (args: string[], cwd: string, env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [cli, ...args], { cwd, env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8', timeout: 15000 });

  it('works end to end and the add command from the hint creates a served file', async () => {
    const dir = await proj({ devDependencies: { vite: '5' }, scripts: { dev: 'vite' } });
    const init = sh(['init', '--yes'], dir);
    expect(init.status).toBe(0);
    expect(init.stdout).toContain('VITE_API_URL');
    expect(sh(['validate'], dir).status).toBe(0);
    expect(sh(['add', 'GET', '/books/:id'], dir).stdout).toContain('demo/GET/books/[id].json');
    expect(existsSync(path.join(dir, 'demo/GET/books/[id].json'))).toBe(true);
    expect(sh(['list'], dir).stdout).toContain('/api/books/:id');
  });

  it('run without a config creates one with --yes and then runs', async () => {
    const dir = await proj({ scripts: { dev: 'node -e "0"' } });
    const r = sh(['run', '--yes', '--', 'node', '-e', '0'], dir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Created demo-mode.config.json');
    expect(r.stdout).toContain('Demo mode ON');
    expect((await json(path.join(dir, 'package.json'))).scripts['dev:demo']).toBeUndefined();
  });
});
