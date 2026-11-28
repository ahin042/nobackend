import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DemoError } from '../src/errors.js';
import { fileDropPath, loadFixtures, pathFromFileDrop } from '../src/fixtures.js';

async function setup(files: Record<string, unknown | string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-fx-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

describe('file-drop mapping', () => {
  it('maps file names to routes and back', () => {
    expect(pathFromFileDrop(['books.json'])).toBe('/books');
    expect(pathFromFileDrop(['books', '[id].json'])).toBe('/books/:id');
    expect(pathFromFileDrop(['index.json'])).toBe('/');
    expect(fileDropPath('get', '/books/:id')).toBe('GET/books/[id].json');
    expect(fileDropPath('GET', '/')).toBe('GET/index.json');
  });
});

describe('loadFixtures', () => {
  it('loads file-drop files with the file content as body', async () => {
    const dir = await setup({ 'GET/books.json': [{ id: 1 }], 'POST/books.json': { id: 3 }, 'GET/books/[id].json': { ok: true } });
    const { routes } = await loadFixtures(dir);
    expect(routes.map((x) => `${x.method} ${x.path}`).sort()).toEqual(['GET /books', 'GET /books/:id', 'POST /books']);
    expect(routes.find((x) => x.method === 'POST')?.body).toEqual({ id: 3 });
  });

  it('loads routes files with defaults and resolves bodyFile', async () => {
    const dir = await setup({
      'a.json': { routes: [{ method: 'get', path: '/x', bodyFile: 'errors/e.json', status: 500 }] },
      'errors/e.json': { message: 'boom' },
    });
    const { routes } = await loadFixtures(dir);
    expect(routes[0]).toMatchObject({ method: 'GET', path: '/x', status: 500, delay: 0, body: { message: 'boom' } });
  });

  it('ignores plain JSON assets that are not route files', async () => {
    const dir = await setup({ 'errors/e.json': { message: 'x' } });
    expect((await loadFixtures(dir)).routes).toHaveLength(0);
  });

  it('reports file, route number and field on invalid routes', async () => {
    const dir = await setup({ 'bad.json': { routes: [{ method: 'GET', path: '/ok' }, { method: 'GET', path: 'nope', status: 99 }] } });
    const err = await loadFixtures(dir).catch((e) => e as DemoError);
    expect(err).toBeInstanceOf(DemoError);
    expect((err as DemoError).reason).toContain('bad.json: routes[1] (route #2) path');
    expect((err as DemoError).reason).toContain('status');
  });

  it('rejects body together with bodyFile and unknown keys', async () => {
    const dir = await setup({ 'a.json': { routes: [{ method: 'GET', path: '/x', body: 1, bodyFile: 'b.json' }] } });
    await expect(loadFixtures(dir)).rejects.toThrow(/Invalid sample response/);
    const dir2 = await setup({ 'a.json': { routes: [{ method: 'GET', path: '/x', statusCode: 200 }] } });
    await expect(loadFixtures(dir2)).rejects.toThrow(/Invalid sample response/);
  });

  it('fails clearly on a missing or escaping bodyFile', async () => {
    const dir = await setup({ 'a.json': { routes: [{ method: 'GET', path: '/x', bodyFile: 'nope.json' }] } });
    await expect(loadFixtures(dir)).rejects.toThrow(/does not exist/);
    const dir2 = await setup({ 'a.json': { routes: [{ method: 'GET', path: '/x', bodyFile: '../secret.json' }] } });
    await expect(loadFixtures(dir2)).rejects.toThrow(/outside the fixtures folder/);
  });

  it('warns about duplicate method+path (variable names ignored) but keeps scenarios apart', async () => {
    const dir = await setup({
      'a.json': { routes: [{ method: 'GET', path: '/b/:id' }, { method: 'GET', path: '/b', scenario: 'empty' }, { method: 'GET', path: '/b' }] },
      'b.json': { routes: [{ method: 'GET', path: '/b/:bookId' }] },
    });
    const { warnings } = await loadFixtures(dir);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Duplicate route GET /b/:bookId');
  });

  it('warns (does not throw) when the folder is missing', async () => {
    const { routes, warnings } = await loadFixtures(path.join(os.tmpdir(), 'dm-does-not-exist-xyz'));
    expect(routes).toEqual([]);
    expect(warnings[0]).toMatch(/not found/);
  });
});
