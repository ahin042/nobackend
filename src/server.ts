import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { DemoConfig } from './config.js';
import { DEMO_HEADER, INSPECT_PATH, TOOL_NAME } from './constants.js';
import { DemoError } from './errors.js';
import { fileDropPath, loadFixtures, watchFixtures, type RouteDef } from './fixtures.js';
import { ProxyError, forward, readBody } from './proxy.js';
import { Router, render } from './router.js';

export interface RequestLog {
  time: string;
  method: string;
  path: string;
  status: number;
  matched: boolean;
}

export interface Unmatched {
  method: string;
  /** Path relative to basePath, e.g. /users */
  path: string;
  file: string;
  command: string;
}

export interface DemoServerOptions {
  config: DemoConfig;
  /** Absolute path of the fixtures folder. */
  fixturesDir: string;
  scenario?: string;
  log?: (message: string) => void;
  onUnmatched?: (info: Unmatched) => void;
  onRequest?: (entry: RequestLog) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_LOG = 50;

export function unmatchedInfo(config: DemoConfig, method: string, relPath: string): Unmatched {
  const m = method.toUpperCase();
  return {
    method: m,
    path: relPath,
    file: `${config.fixturesDir.replace(/\/+$/, '')}/${fileDropPath(m, relPath)}`,
    command: `npx ${TOOL_NAME} add ${m} ${relPath}`,
  };
}

function probeBusy(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const target = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
    const s = net.connect({ host: target, port });
    const done = (busy: boolean) => {
      s.destroy();
      resolve(busy);
    };
    s.setTimeout(300, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

/** Listens on `port`, or the next free port if it is in use. Returns the port actually used. */
export async function listenWithFallback(server: http.Server, host: string, port: number): Promise<number> {
  const attempts = port === 0 ? 1 : 50;
  for (let i = 0; i < attempts; i++) {
    const candidate = port === 0 ? 0 : port + i;
    if (candidate !== 0 && (await probeBusy(host, candidate))) continue;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(candidate, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      return (server.address() as net.AddressInfo).port;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EADDRINUSE' && code !== 'EACCES') {
        throw new DemoError(`Could not listen on ${host}:${candidate}`, (err as Error).message, 'Check --host / --port, or free the port.');
      }
    }
  }
  throw new DemoError(
    `No free port found starting at ${port}`,
    `Ports ${port}-${port + attempts - 1} are all in use.`,
    'Pass a different start port with --port <number>.',
  );
}

export class DemoServer {
  readonly server: http.Server;
  routes: RouteDef[] = [];
  warnings: string[] = [];
  port = 0;
  private router = new Router([]);
  private readonly requests: RequestLog[] = [];
  private stopWatch: () => void = () => {};

  constructor(private readonly opts: DemoServerOptions) {
    if (opts.config.unmatched === 'proxy' && !opts.config.target) {
      throw new DemoError(
        'unmatched is "proxy" but no target is set',
        'The proxy needs to know the real backend address.',
        'Set "target": "https://api.example.com" in the config, or use "unmatched": "404".',
      );
    }
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch((err) => {
        if (!res.headersSent) this.sendJson(res, 500, { error: `${TOOL_NAME}: internal error`, message: String((err as Error).message) });
        else res.end();
      });
    });
  }

  get url(): string {
    const host = ['0.0.0.0', '::'].includes(this.opts.config.host) ? '127.0.0.1' : this.opts.config.host;
    return `http://${host.includes(':') ? `[${host}]` : host}:${this.port}`;
  }

  get apiUrl(): string {
    return this.url + this.opts.config.basePath;
  }

  /** (Re)reads sample files. On error the previous routes stay active. */
  async reload(): Promise<void> {
    const loaded = await loadFixtures(this.opts.fixturesDir);
    this.routes = loaded.routes;
    this.warnings = loaded.warnings;
    this.router = new Router(loaded.routes);
  }

  async listen(): Promise<number> {
    await this.reload();
    this.port = await listenWithFallback(this.server, this.opts.config.host, this.opts.config.port);
    this.stopWatch = watchFixtures(this.opts.fixturesDir, () => {
      this.reload().then(
        () => this.opts.log?.(`Reloaded sample responses (${this.routes.length} routes)`),
        (err) => this.opts.log?.(err instanceof DemoError ? err.format() : String(err)),
      );
    });
    return this.port;
  }

  close(): Promise<void> {
    this.stopWatch();
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  private baseHeaders(res: http.ServerResponse): void {
    res.setHeader(DEMO_HEADER, 'true');
    if (this.opts.config.cors) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', '*');
    }
  }

  private sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
  }

  private record(entry: Omit<RequestLog, 'time'>): void {
    const full = { time: new Date().toISOString(), ...entry };
    this.requests.unshift(full);
    if (this.requests.length > MAX_LOG) this.requests.pop();
    this.opts.onRequest?.(full);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const { config, scenario } = this.opts;
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://localhost');
    this.baseHeaders(res);

    if (config.cors && method === 'OPTIONS' && req.headers['access-control-request-method']) {
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS');
      const reqHeaders = req.headers['access-control-request-headers'];
      res.setHeader('Access-Control-Allow-Headers', typeof reqHeaders === 'string' ? reqHeaders : '*');
      res.setHeader('Access-Control-Max-Age', '600');
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === INSPECT_PATH || url.pathname === INSPECT_PATH + '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(INSPECT_HTML);
      return;
    }
    if (url.pathname === INSPECT_PATH + '/state') {
      this.sendJson(res, 200, {
        basePath: config.basePath,
        scenario: scenario ?? null,
        unmatched: config.unmatched,
        warnings: this.warnings,
        routes: this.routes.map((r) => ({ method: r.method, path: r.path, status: r.status, scenario: r.scenario ?? null, source: r.source })),
        requests: this.requests,
      });
      return;
    }

    const base = config.basePath;
    const underBase = base === '' || url.pathname === base || url.pathname.startsWith(base + '/');
    const rel = underBase ? url.pathname.slice(base.length) || '/' : url.pathname;

    const match = underBase ? this.router.match(method, rel, scenario) : undefined;
    if (match) {
      const query = Object.fromEntries(url.searchParams.entries());
      const out = render(match.route, { params: match.params, query });
      if (match.route.delay > 0) await sleep(match.route.delay);
      for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
      const hasContentType = Object.keys(out.headers).some((k) => k.toLowerCase() === 'content-type');
      let payload: Buffer | undefined;
      if (out.body !== undefined && ![204, 304].includes(out.status)) {
        if (typeof out.body === 'string' && hasContentType) payload = Buffer.from(out.body);
        else {
          payload = Buffer.from(JSON.stringify(out.body));
          if (!hasContentType) res.setHeader('Content-Type', 'application/json; charset=utf-8');
        }
      }
      if (payload) res.setHeader('Content-Length', payload.length);
      res.writeHead(out.status);
      res.end(method === 'HEAD' ? undefined : payload);
      this.record({ method, path: url.pathname, status: out.status, matched: true });
      return;
    }

    if (config.unmatched === 'proxy' && config.target && underBase) {
      try {
        const result = await forward({
          target: config.target,
          method,
          pathAndQuery: rel + url.search,
          headers: req.headers,
          body: await readBody(req),
        });
        for (const [k, v] of Object.entries(result.headers)) res.setHeader(k, v);
        res.setHeader('Content-Length', result.body.length);
        res.writeHead(result.status);
        res.end(method === 'HEAD' ? undefined : result.body);
        this.record({ method, path: url.pathname, status: result.status, matched: false });
      } catch (err) {
        if (!(err instanceof ProxyError)) throw err;
        this.sendJson(res, 502, { error: `${TOOL_NAME}: could not reach the real backend`, message: err.message, target: config.target });
        this.record({ method, path: url.pathname, status: 502, matched: false });
      }
      return;
    }

    const info = unmatchedInfo(config, method, rel);
    this.sendJson(res, 404, {
      error: `${TOOL_NAME}: 등록되지 않은 경로`,
      method,
      path: url.pathname,
      hint: `${config.fixturesDir.replace(/\/+$/, '')}/ 폴더에 이 경로를 추가하세요`,
      create: info.file,
      command: info.command,
    });
    this.record({ method, path: url.pathname, status: 404, matched: false });
    this.opts.onUnmatched?.(info);
  }
}

export function resolveFixturesDir(root: string, config: DemoConfig): string {
  return path.resolve(root, config.fixturesDir);
}

const INSPECT_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>demo-mode</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{font:14px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:60rem;padding:0 1rem;color:#222}
h1{font-size:1.3rem} h2{font-size:1rem;margin-top:2rem} table{border-collapse:collapse;width:100%}
td,th{text-align:left;padding:.3rem .6rem;border-bottom:1px solid #ddd;font-family:ui-monospace,monospace;font-size:13px}
.ok{color:#0a7a2f}.miss{color:#c0392b}.muted{color:#777}.warn{background:#fff6d6;padding:.4rem .6rem;margin:.3rem 0}
</style></head><body>
<h1>demo-mode is ON <span class="muted" id="meta"></span></h1>
<div id="warnings"></div>
<h2>Registered routes (<span id="rc">0</span>)</h2>
<table><thead><tr><th>Method</th><th>Path</th><th>Status</th><th>Scenario</th><th>File</th></tr></thead><tbody id="routes"></tbody></table>
<h2>Recent requests</h2>
<table><thead><tr><th>Time</th><th></th><th>Method</th><th>Path</th><th>Status</th></tr></thead><tbody id="reqs"></tbody></table>
<script>
function row(cells,cls){var tr=document.createElement('tr');cells.forEach(function(c){var td=document.createElement('td');td.textContent=c;if(cls&&c===cls[0])td.className=cls[1];tr.appendChild(td)});return tr}
function fill(id,rows){var el=document.getElementById(id);el.textContent='';rows.forEach(function(r){el.appendChild(r)})}
function load(){fetch('/__demo/state').then(function(r){return r.json()}).then(function(s){
document.getElementById('meta').textContent='base '+s.basePath+(s.scenario?' · scenario '+s.scenario:'');
document.getElementById('rc').textContent=s.routes.length;
var w=document.getElementById('warnings');w.textContent='';s.warnings.forEach(function(m){var d=document.createElement('div');d.className='warn';d.textContent=m;w.appendChild(d)});
fill('routes',s.routes.map(function(r){return row([r.method,s.basePath+r.path,r.status,r.scenario||'',r.source])}));
fill('reqs',s.requests.map(function(q){return row([q.time.slice(11,19),q.matched?'✓ match':'✗ not found',q.method,q.path,q.status],q.matched?['✓ match','ok']:['✗ not found','miss'])}));
})}
load();setInterval(load,1500);
</script></body></html>`;
