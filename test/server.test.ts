import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';
import { DemoServer, type DemoServerOptions, type Unmatched } from '../src/server.js';

const open: Array<{ close: () => Promise<void> }> = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function fixturesDir(files: Record<string, unknown>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-srv-'));
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), JSON.stringify(content));
  }
  return dir;
}

async function start(
  files: Record<string, unknown>,
  cfg: Record<string, unknown> = {},
  extra: Partial<DemoServerOptions> = {},
) {
  const dir = await fixturesDir(files);
  const config = parseConfig({ port: 0, ...cfg }, 'test');
  const s = new DemoServer({ config, fixturesDir: dir, ...extra });
  await s.listen();
  open.push(s);
  return { s, dir, base: s.url };
}

const BOOKS = {
  'a.json': {
    routes: [
      { method: 'GET', path: '/books', body: [{ id: 1 }] },
      { method: 'GET', path: '/books', scenario: 'empty', body: [] },
      { method: 'GET', path: '/books/:id', body: { id: '{{params.id}}', page: '{{query.page}}' } },
      { method: 'POST', path: '/books', status: 201, delay: 80, headers: { Location: '/books/3' }, body: { id: 3 } },
      { method: 'GET', path: '/books/error', status: 500, body: { message: 'boom' } },
    ],
  },
};

describe('DemoServer', () => {
  it('serves registered routes with status, headers, delay and the demo header', async () => {
    const { base } = await start(BOOKS);
    const t = Date.now();
    const res = await fetch(`${base}/api/books`, { method: 'POST' });
    expect(Date.now() - t).toBeGreaterThanOrEqual(70);
    expect(res.status).toBe(201);
    expect(res.headers.get('location')).toBe('/books/3');
    expect(res.headers.get('x-demo-mode')).toBe('true');
    expect(await res.json()).toEqual({ id: 3 });
  });

  it('substitutes params and query; static route beats :id', async () => {
    const { base } = await start(BOOKS);
    expect(await (await fetch(`${base}/api/books/7?page=2`)).json()).toEqual({ id: '7', page: '2' });
    expect((await fetch(`${base}/api/books/error`)).status).toBe(500);
  });

  it('applies the scenario', async () => {
    const { base } = await start(BOOKS, {}, { scenario: 'empty' });
    expect(await (await fetch(`${base}/api/books`)).json()).toEqual([]);
  });

  it('answers CORS preflight and adds CORS headers; both off when cors=false', async () => {
    const { base } = await start(BOOKS);
    const pre = await fetch(`${base}/api/books`, { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-foo' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('*');
    expect(pre.headers.get('access-control-allow-headers')).toBe('x-foo');
    const off = await start(BOOKS, { cors: false });
    const res = await fetch(`${off.base}/api/books`);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('returns a helpful 404 JSON and reports the unmatched route', async () => {
    const seen: Unmatched[] = [];
    const { base } = await start(BOOKS, {}, { onUnmatched: (u) => seen.push(u) });
    const res = await fetch(`${base}/api/users/5`);
    expect(res.status).toBe(404);
    expect(res.headers.get('x-demo-mode')).toBe('true');
    const body = await res.json();
    expect(body).toMatchObject({ method: 'GET', path: '/api/users/5', create: 'demo/GET/users/5.json', command: 'npx demo-mode add GET /users/5' });
    expect(body.error).toContain('등록되지 않은 경로');
    expect(seen).toHaveLength(1);
    expect((await fetch(`${base}/elsewhere`)).status).toBe(404);
  });

  it('picks up a new file-drop file without restarting', async () => {
    const { base, dir, s } = await start(BOOKS);
    expect((await fetch(`${base}/api/authors`)).status).toBe(404);
    await mkdir(path.join(dir, 'GET'), { recursive: true });
    await writeFile(path.join(dir, 'GET', 'authors.json'), JSON.stringify([{ name: 'A' }]));
    await s.reload();
    expect(await (await fetch(`${base}/api/authors`)).json()).toEqual([{ name: 'A' }]);
  });

  it('reloads on its own through the file watcher', async () => {
    const { base, dir } = await start(BOOKS);
    await mkdir(path.join(dir, 'GET'), { recursive: true });
    await writeFile(path.join(dir, 'GET', 'watched.json'), '{"w":1}');
    let status = 404;
    for (let i = 0; i < 40 && status !== 200; i++) {
      await new Promise((r) => setTimeout(r, 100));
      status = (await fetch(`${base}/api/watched`)).status;
    }
    expect(status).toBe(200);
  });

  it('falls back to the next free port when the port is taken', async () => {
    const blocker = net.createServer().listen(0, '127.0.0.1');
    await new Promise((r) => blocker.once('listening', r));
    const taken = (blocker.address() as net.AddressInfo).port;
    try {
      const dir = await fixturesDir(BOOKS);
      const s = new DemoServer({ config: parseConfig({ port: taken }, 't'), fixturesDir: dir });
      await s.listen();
      open.push(s);
      expect(s.port).not.toBe(taken);
      expect(s.port).toBeGreaterThan(taken);
      expect((await fetch(`${s.url}/api/books`)).status).toBe(200);
    } finally {
      blocker.close();
    }
  });

  it('exposes routes and recent requests on /__demo', async () => {
    const { base } = await start(BOOKS);
    await fetch(`${base}/api/books`);
    await fetch(`${base}/api/nope`);
    const html = await fetch(`${base}/__demo`);
    expect(html.headers.get('content-type')).toContain('text/html');
    const state = await (await fetch(`${base}/__demo/state`)).json();
    expect(state.routes).toHaveLength(5);
    expect(state.requests.map((r: { matched: boolean }) => r.matched)).toEqual([false, true]);
  });

  it('forwards unmatched requests to the target when unmatched=proxy', async () => {
    const backend = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ real: true, url: req.url }));
    });
    await new Promise<void>((r) => backend.listen(0, '127.0.0.1', r));
    const target = `http://127.0.0.1:${(backend.address() as net.AddressInfo).port}/v1`;
    try {
      const { base } = await start(BOOKS, { unmatched: 'proxy', target });
      expect(await (await fetch(`${base}/api/other?x=1`)).json()).toEqual({ real: true, url: '/v1/other?x=1' });
      expect(await (await fetch(`${base}/api/books`)).json()).toEqual([{ id: 1 }]);
    } finally {
      backend.close();
    }
  });

  it('refuses unmatched=proxy without a target', () => {
    expect(() => new DemoServer({ config: parseConfig({ unmatched: 'proxy' }, 't'), fixturesDir: '/x' })).toThrow(/no target/);
  });
});
