import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectStatus } from '../src/status.js';

async function proj(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-status-'));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  }
  return dir;
}
const pkg = JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '^5' } });

describe('collectStatus', () => {
  it('reports a Vite project without config', async () => {
    const s = await collectStatus(await proj({ 'package.json': pkg }), undefined, {});
    expect(s).toMatchObject({ framework: 'vite', suggestedEnvVar: 'VITE_API_URL', devCommand: 'npm run dev' });
    expect(s.config.exists).toBe(false);
    expect(s.decision).toBeUndefined();
  });

  it('reports routes, scenarios and a start decision when the API address is empty', async () => {
    const dir = await proj({
      'package.json': pkg,
      'demo-mode.config.json': '{ "apiEnvVar": "VITE_API_URL" }',
      'demo/books.json': JSON.stringify({ routes: [{ method: 'GET', path: '/books', body: [] }, { method: 'GET', path: '/books', scenario: 'empty', body: [] }] }),
    });
    const s = await collectStatus(dir, undefined, {});
    expect(s.config).toMatchObject({ exists: true, valid: true, apiEnvVar: 'VITE_API_URL' });
    expect(s.routes).toMatchObject({ count: 2, scenarios: ['empty'] });
    expect(s.decision?.action).toBe('start');
  });

  it('says skip when a real address exists, without exposing its value', async () => {
    const dir = await proj({ 'package.json': pkg, 'demo-mode.config.json': '{ "apiEnvVar": "VITE_API_URL" }', 'demo/a.json': '{"routes":[]}', '.env': 'VITE_API_URL=https://secret.example.com\nOTHER=1\n' });
    const s = await collectStatus(dir, undefined, {});
    expect(s.apiAddress).toEqual({ set: true, source: '.env' });
    expect(s.decision?.action).toBe('skip');
    expect(JSON.stringify(s)).not.toContain('secret.example.com');
  });

  it('reports NODE_ENV=production as block and an invalid config as a problem', async () => {
    const dir = await proj({ 'package.json': pkg, 'demo-mode.config.json': '{ "port": "x" }' });
    const bad = await collectStatus(dir, undefined, {});
    expect(bad.config).toMatchObject({ exists: true, valid: false });
    expect(bad.config.problem).toContain('port');
    const ok = await proj({ 'package.json': pkg, 'demo-mode.config.json': '{}', 'demo/a.json': '{"routes":[]}' });
    expect((await collectStatus(ok, undefined, { NODE_ENV: 'production' })).decision?.action).toBe('block');
  });

  it('explains a missing dev script', async () => {
    const s = await collectStatus(await proj({ 'package.json': '{}' }), undefined, {});
    expect(s.devCommand).toBeNull();
    expect(s.devCommandProblem).toContain('dev');
  });

  it('finds node_modules hoisted into a parent folder (workspaces)', async () => {
    const root = await proj({ 'node_modules/.keep': '', 'packages/app/package.json': pkg });
    const nested = await collectStatus(path.join(root, 'packages', 'app'), undefined, {});
    expect(nested.dependenciesInstalled).toBe(true);
  });

  it('reports dependenciesInstalled false when no node_modules exists up the tree', async () => {
    const s = await collectStatus(await proj({ 'package.json': pkg }), undefined, {});
    expect(s.dependenciesInstalled).toBe(false);
  });
});
