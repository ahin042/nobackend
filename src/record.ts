import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { ConfigNotFoundError, defaultConfig, loadConfig, type DemoConfig } from './config.js';
import { DEMO_HEADER, TOOL_NAME } from './constants.js';
import { DemoError } from './errors.js';
import { ProxyError, forward, readBody } from './proxy.js';
import { consoleOutput, runChild, type Output } from './run.js';
import { decide, isExternalHost } from './safety.js';
import { listenWithFallback, resolveFixturesDir } from './server.js';

const ALWAYS_SENSITIVE = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie']);
/** Harmless but noisy headers that make recordings differ on every run. */
const NOISE = new Set(['date', 'server', 'x-powered-by', 'etag', 'last-modified', 'keep-alive', 'age', 'via']);

/** Headers that must never be written to disk. */
export function isSensitiveHeader(name: string): boolean {
  const n = name.toLowerCase();
  return ALWAYS_SENSITIVE.has(n) || n.includes('token') || n.includes('key') || n.includes('secret');
}

export function filterHeaders(headers: Record<string, string | string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (isSensitiveHeader(k) || NOISE.has(k.toLowerCase())) continue;
    out[k] = Array.isArray(v) ? v.join(', ') : v;
  }
  return out;
}

function slug(method: string, routePath: string): string {
  const s = routePath
    .split('/')
    .filter(Boolean)
    .join('_')
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .slice(0, 80);
  return `${method.toUpperCase()}_${s || 'index'}`;
}

/** Writes demo/recorded/<METHOD>_<path>.json. Existing files are never overwritten: a numeric suffix is added. */
export async function saveRecording(
  fixturesDir: string,
  route: { method: string; path: string; status: number; headers: Record<string, string>; body: unknown },
): Promise<string> {
  const dir = path.join(fixturesDir, 'recorded');
  await mkdir(dir, { recursive: true });
  const base = slug(route.method, route.path);
  const content = JSON.stringify({ routes: [route] }, null, 2) + '\n';
  for (let i = 1; i < 10_000; i++) {
    const file = path.join(dir, `${base}${i === 1 ? '' : `-${i}`}.json`);
    try {
      await writeFile(file, content, { flag: 'wx' });
      return path.relative(path.dirname(fixturesDir), file).split(path.sep).join('/');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  throw new DemoError('Could not pick a file name for the recording', 'Too many recordings with the same name.', 'Clean up demo/recorded/ and try again.');
}

function decodeBody(contentType: string, body: Buffer): { ok: boolean; value: unknown } {
  if (body.length === 0) return { ok: true, value: undefined };
  const text = body.toString('utf8');
  if (/json/i.test(contentType)) {
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch {
      return { ok: true, value: text };
    }
  }
  if (/^text\/|xml|javascript/i.test(contentType)) return { ok: true, value: text };
  return { ok: false, value: undefined };
}

export interface RecorderOptions {
  config: DemoConfig;
  fixturesDir: string;
  target: string;
  out?: Output;
}

export interface Recorder {
  port: number;
  url: string;
  apiUrl: string;
  close: () => Promise<void>;
}

export async function startRecorder(opts: RecorderOptions): Promise<Recorder> {
  const { config, target } = opts;
  const out = opts.out ?? consoleOutput;
  const base = config.basePath;

  const server = http.createServer((req, res) => {
    void (async () => {
      const method = (req.method ?? 'GET').toUpperCase();
      const url = new URL(req.url ?? '/', 'http://localhost');
      res.setHeader(DEMO_HEADER, 'true');
      if (config.cors) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Expose-Headers', '*');
        if (method === 'OPTIONS' && req.headers['access-control-request-method']) {
          res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS');
          const h = req.headers['access-control-request-headers'];
          res.setHeader('Access-Control-Allow-Headers', typeof h === 'string' ? h : '*');
          res.writeHead(204).end();
          return;
        }
      }
      const underBase = base === '' || url.pathname === base || url.pathname.startsWith(base + '/');
      if (!underBase) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `${TOOL_NAME}: outside basePath`, hint: `Requests must start with ${base}` }));
        return;
      }
      const rel = url.pathname.slice(base.length) || '/';
      try {
        const result = await forward({ target, method, pathAndQuery: rel + url.search, headers: req.headers, body: await readBody(req) });
        // Save first, then answer, so a recording is on disk by the time the app sees the response.
        const ct = String(result.headers['content-type'] ?? '');
        const decoded = decodeBody(ct, result.body);
        if (!decoded.ok) {
          out.warn(`• ${method} ${rel} → ${result.status} not saved (binary response: ${ct || 'unknown type'})`);
        } else {
          try {
            const saved = await saveRecording(opts.fixturesDir, {
              method,
              path: rel,
              status: result.status,
              headers: filterHeaders(result.headers),
              body: decoded.value,
            });
            out.log(`  ✓ ${method} ${rel} → ${result.status}  saved ${saved}`);
          } catch (err) {
            out.warn(`✗ ${method} ${rel} could not be saved: ${(err as Error).message}`);
          }
        }
        for (const [k, v] of Object.entries(result.headers)) res.setHeader(k, v);
        res.setHeader('Content-Length', result.body.length);
        res.writeHead(result.status);
        res.end(method === 'HEAD' ? undefined : result.body);
      } catch (err) {
        if (res.headersSent) return;
        const msg = err instanceof ProxyError ? err.message : (err as Error).message;
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `${TOOL_NAME}: could not reach the real backend`, message: msg, target }));
        out.warn(`✗ ${method} ${rel} → ${msg}`);
      }
    })();
  });

  const port = await listenWithFallback(server, config.host, config.port);
  const host = ['0.0.0.0', '::'].includes(config.host) ? '127.0.0.1' : config.host;
  const url = `http://${host}:${port}`;
  return {
    port,
    url,
    apiUrl: url + base,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export interface RecordCommandOptions {
  cwd: string;
  configPath?: string | undefined;
  target?: string | undefined;
  port?: number | undefined;
  host?: string | undefined;
  command?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  out?: Output | undefined;
}

export async function runRecord(opts: RecordCommandOptions): Promise<number> {
  const out = opts.out ?? consoleOutput;
  const env = opts.env ?? process.env;

  if (decide({ demoMode: 'on', nodeEnv: env.NODE_ENV, hasRealApiUrl: false, force: false }).action === 'block') {
    out.warn(
      new DemoError(
        'Recording will not start: NODE_ENV=production',
        'The recorder forwards your requests to a real backend; it is for local development only.',
        'Run it without NODE_ENV=production.',
      ).format(),
    );
    return 1;
  }

  let loaded;
  try {
    loaded = await loadConfig(opts.configPath, opts.cwd);
  } catch (err) {
    if (!(err instanceof ConfigNotFoundError) || opts.configPath) throw err;
    loaded = defaultConfig(opts.cwd);
  }
  const config: DemoConfig = {
    ...loaded.config,
    ...(opts.port !== undefined ? { port: opts.port } : {}),
    ...(opts.host !== undefined ? { host: opts.host } : {}),
  };
  const target = opts.target ?? config.target;
  if (!target) {
    throw new DemoError(
      'No backend address to record from',
      'record forwards requests to your real backend, but neither --target nor "target" in the config is set.',
      `Run: ${TOOL_NAME} record --target https://api.example.com`,
    );
  }
  try {
    new URL(target);
  } catch {
    throw new DemoError(`Invalid target "${target}"`, 'It is not a full URL.', 'Use something like https://api.example.com (with http:// or https://).');
  }

  const fixturesDir = resolveFixturesDir(loaded.root, config);
  const rec = await startRecorder({ config, fixturesDir, target, out });
  out.log(`● Recording ${rec.apiUrl} → ${target}`);
  out.log(`  ${opts.command ? `${config.apiEnvVar} is set for your app` : `Set ${config.apiEnvVar}=${rec.apiUrl} in your app, then use it`}. Saving to ${config.fixturesDir}/recorded/`);
  out.log('  Sensitive headers (Authorization, Cookie, *token*, *key*, *secret*) are not saved. Check bodies before committing.');
  if (isExternalHost(config.host)) out.warn(`⚠ Listening on ${config.host}: other devices on your network can reach this recorder.`);

  try {
    if (opts.command) return await runChild(opts.command, { ...env, [config.apiEnvVar]: rec.apiUrl }, loaded.root, out);
    await new Promise<void>((resolve) => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
    return 0;
  } finally {
    await rec.close();
  }
}
