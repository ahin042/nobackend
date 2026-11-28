import { mkdtemp, readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';
import { loadFixtures } from '../src/fixtures.js';
import { filterHeaders, isSensitiveHeader, runRecord, saveRecording, startRecorder, type Recorder } from '../src/record.js';
import { DemoServer } from '../src/server.js';

const SECRET_COOKIE = 'session=super-secret-cookie-value';
const SECRET_AUTH = 'Bearer super-secret-auth-value';

let backend: http.Server | undefined;
let recorder: Recorder | undefined;
afterEach(async () => {
  await recorder?.close();
  backend?.close();
  backend = recorder = undefined;
});

async function fakeBackend(): Promise<{ target: string; seen: http.IncomingHttpHeaders[] }> {
  const seen: http.IncomingHttpHeaders[] = [];
  backend = http.createServer((req, res) => {
    seen.push(req.headers);
    if (req.url === '/v1/text') {
      res.setHeader('content-type', 'text/plain');
      return void res.end('hello');
    }
    if (req.url === '/v1/image') {
      res.setHeader('content-type', 'image/png');
      return void res.end(Buffer.from([1, 2, 3]));
    }
    res.setHeader('content-type', 'application/json');
    res.setHeader('set-cookie', [SECRET_COOKIE, 'other=1']);
    res.setHeader('x-api-key', 'key-in-response');
    res.setHeader('x-auth-token', 'tok-in-response');
    res.setHeader('x-client-secret', 'sec-in-response');
    res.setHeader('x-request-id', 'abc');
    res.statusCode = req.url?.includes('missing') ? 404 : 200;
    res.end(JSON.stringify({ ok: true, url: req.url }));
  });
  await new Promise<void>((r) => backend!.listen(0, '127.0.0.1', r));
  return { target: `http://127.0.0.1:${(backend!.address() as net.AddressInfo).port}/v1`, seen };
}

async function setup() {
  const { target, seen } = await fakeBackend();
  const root = await mkdtemp(path.join(os.tmpdir(), 'dm-rec-'));
  const fixturesDir = path.join(root, 'demo');
  const config = parseConfig({ port: 0 }, 't');
  recorder = await startRecorder({ config, fixturesDir, target, out: { log: () => {}, warn: () => {} } });
  return { target, seen, fixturesDir, rec: recorder, config };
}

const listRecorded = async (dir: string) => (await readdir(path.join(dir, 'recorded'))).sort();

describe('header filtering', () => {
  it('flags Authorization, Cookie, Set-Cookie and names containing token/key/secret', () => {
    for (const h of ['Authorization', 'COOKIE', 'Set-Cookie', 'X-Api-Key', 'x-auth-token', 'X-Client-Secret', 'Proxy-Authorization']) {
      expect(isSensitiveHeader(h), h).toBe(true);
    }
    for (const h of ['Content-Type', 'Location', 'X-Request-Id']) expect(isSensitiveHeader(h), h).toBe(false);
  });

  it('filterHeaders keeps only safe headers', () => {
    expect(filterHeaders({ 'content-type': 'a', 'set-cookie': ['x'], 'x-api-key': 'k', date: 'now', location: '/x' })).toEqual({ 'content-type': 'a', location: '/x' });
  });
});

describe('recorder', () => {
  it('forwards to the backend, saves the response, and keeps Authorization/Cookie values out of the files', async () => {
    const { rec, seen, fixturesDir } = await setup();
    const res = await fetch(`${rec.apiUrl}/books/1?x=1`, { headers: { Authorization: SECRET_AUTH, Cookie: SECRET_COOKIE } });
    expect(await res.json()).toEqual({ ok: true, url: '/v1/books/1?x=1' });
    expect(res.headers.get('x-demo-mode')).toBe('true');
    // the backend really received the credentials (it is a pass-through)...
    expect(seen[0]?.authorization).toBe(SECRET_AUTH);

    const files = await listRecorded(fixturesDir);
    expect(files).toEqual(['GET_books_1.json']);
    const raw = await readFile(path.join(fixturesDir, 'recorded', files[0]!), 'utf8');
    // ...but nothing sensitive ends up on disk
    for (const needle of ['super-secret-auth-value', 'super-secret-cookie-value', 'key-in-response', 'tok-in-response', 'sec-in-response', 'Authorization', 'Cookie']) {
      expect(raw.toLowerCase()).not.toContain(needle.toLowerCase());
    }
    const saved = JSON.parse(raw).routes[0];
    expect(saved).toMatchObject({ method: 'GET', path: '/books/1', status: 200, body: { ok: true } });
    expect(saved.headers['x-request-id']).toBe('abc');
  });

  it('never overwrites: the same request again creates a new file', async () => {
    const { rec, fixturesDir } = await setup();
    await fetch(`${rec.apiUrl}/books`);
    await fetch(`${rec.apiUrl}/books`);
    await fetch(`${rec.apiUrl}/books`);
    expect(await listRecorded(fixturesDir)).toEqual(['GET_books-2.json', 'GET_books-3.json', 'GET_books.json']);
  });

  it('does not overwrite a file that already exists on disk', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'dm-rec-'));
    const dir = path.join(root, 'demo');
    await mkdir(path.join(dir, 'recorded'), { recursive: true });
    await writeFile(path.join(dir, 'recorded/GET_books.json'), 'MINE');
    const saved = await saveRecording(dir, { method: 'GET', path: '/books', status: 200, headers: {}, body: [] });
    expect(saved).toBe('demo/recorded/GET_books-2.json');
    expect(await readFile(path.join(dir, 'recorded/GET_books.json'), 'utf8')).toBe('MINE');
  });

  it('records error statuses, text bodies, and skips binary responses', async () => {
    const { rec, fixturesDir } = await setup();
    expect((await fetch(`${rec.apiUrl}/missing`)).status).toBe(404);
    await fetch(`${rec.apiUrl}/text`);
    await fetch(`${rec.apiUrl}/image`);
    const files = await listRecorded(fixturesDir);
    expect(files).toEqual(['GET_missing.json', 'GET_text.json']);
    expect(JSON.parse(await readFile(path.join(fixturesDir, 'recorded/GET_missing.json'), 'utf8')).routes[0].status).toBe(404);
    expect(JSON.parse(await readFile(path.join(fixturesDir, 'recorded/GET_text.json'), 'utf8')).routes[0].body).toBe('hello');
  });

  it('answers CORS preflight without contacting the backend or recording', async () => {
    const { rec, seen, fixturesDir } = await setup();
    const res = await fetch(`${rec.apiUrl}/books`, { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'GET' } });
    expect(res.status).toBe(204);
    expect(seen).toHaveLength(0);
    await expect(listRecorded(fixturesDir)).rejects.toThrow();
  });

  it('returns a clear 502 when the backend is down', async () => {
    const { fixturesDir, config } = await setup();
    const dead = await startRecorder({ config, fixturesDir, target: 'http://127.0.0.1:1', out: { log: () => {}, warn: () => {} } });
    try {
      const res = await fetch(`${dead.apiUrl}/x`);
      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain('could not reach');
    } finally {
      await dead.close();
    }
  });

  it('produces recordings the demo server can serve right away', async () => {
    const { rec, fixturesDir, config } = await setup();
    await fetch(`${rec.apiUrl}/books/1`);
    const loaded = await loadFixtures(fixturesDir);
    expect(loaded.routes).toHaveLength(1);
    const demo = new DemoServer({ config, fixturesDir });
    await demo.listen();
    try {
      expect(await (await fetch(`${demo.apiUrl}/books/1`)).json()).toEqual({ ok: true, url: '/v1/books/1' });
    } finally {
      await demo.close();
    }
  });
});

describe('runRecord', () => {
  const out = () => {
    const warns: string[] = [];
    return { warns, o: { log: () => {}, warn: (m: string) => warns.push(m) } };
  };

  it('explains a missing target', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'dm-rec-'));
    await expect(runRecord({ cwd: root, env: {}, out: out().o })).rejects.toThrow(/No backend address/);
  });

  it('refuses in production', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'dm-rec-'));
    const { warns, o } = out();
    expect(await runRecord({ cwd: root, target: 'https://x.test', env: { NODE_ENV: 'production' }, out: o })).toBe(1);
    expect(warns[0]).toContain('NODE_ENV=production');
  });

  it('records while a child app runs, then stops', async () => {
    const { target } = await fakeBackend();
    const root = await mkdtemp(path.join(os.tmpdir(), 'dm-rec-'));
    await writeFile(path.join(root, 'demo-mode.config.json'), JSON.stringify({ apiEnvVar: 'MY_API_URL', port: 0 }));
    await writeFile(path.join(root, 'app.mjs'), `await fetch(process.env.MY_API_URL + '/books', {headers:{Authorization:'Bearer x'}});`);
    const code = await runRecord({ cwd: root, target, command: 'node app.mjs', env: { PATH: process.env.PATH }, out: out().o });
    expect(code).toBe(0);
    expect(await listRecorded(path.join(root, 'demo'))).toEqual(['GET_books.json']);
  });
});
