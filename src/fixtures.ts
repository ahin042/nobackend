import { existsSync, watch } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { HTTP_METHODS, TOOL_NAME } from './constants.js';
import { DemoError, formatPath } from './errors.js';

export type Method = (typeof HTTP_METHODS)[number];

export interface RouteDef {
  method: Method;
  path: string;
  status: number;
  headers: Record<string, string>;
  /** Parsed response body (already resolved from bodyFile). undefined = empty body. */
  body: unknown;
  delay: number;
  scenario?: string;
  /** File the route came from, relative to the fixtures dir. */
  source: string;
  /** 1-based position inside the file (1 for file-drop files). */
  index: number;
}

export interface LoadedFixtures {
  routes: RouteDef[];
  warnings: string[];
  fileCount: number;
}

const routeSchema = z
  .object({
    method: z
      .string()
      .transform((s) => s.toUpperCase())
      .pipe(z.enum(HTTP_METHODS)),
    path: z.string().refine((p) => p.startsWith('/'), { message: 'must start with "/" (example: "/books/:id")' }),
    status: z.number().int().min(100).max(599).default(200),
    headers: z.record(z.string(), z.string()).default({}),
    body: z.unknown().optional(),
    bodyFile: z.string().min(1).optional(),
    delay: z.number().int().min(0).max(60_000).default(0),
    scenario: z.string().min(1).optional(),
  })
  .strict()
  .refine((r) => !(r.body !== undefined && r.bodyFile !== undefined), {
    message: 'use either "body" or "bodyFile", not both',
  });

const SKIP_DIRS = new Set(['node_modules']);

async function walk(dir: string, base = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const out: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(full, base)));
    else if (e.isFile() && e.name.endsWith('.json')) out.push(path.relative(base, full));
  }
  return out;
}

export function normalizePath(p: string): string {
  const trimmed = p.length > 1 ? p.replace(/\/+$/, '') : p;
  return trimmed || '/';
}

/** demo/GET/books/[id].json -> GET /books/:id */
export function pathFromFileDrop(segments: string[]): string {
  const parts = segments.map((s, i) => (i === segments.length - 1 ? s.replace(/\.json$/, '') : s));
  if (parts[parts.length - 1] === 'index') parts.pop();
  const mapped = parts.map((s) => s.replace(/^\[(.+)\]$/, ':$1'));
  return '/' + mapped.join('/');
}

export function fileDropPath(method: string, routePath: string): string {
  const segs = routePath
    .split('/')
    .filter(Boolean)
    .map((s) => (s.startsWith(':') ? `[${s.slice(1)}]` : s));
  if (segs.length === 0) segs.push('index');
  return [method.toUpperCase(), ...segs].join('/') + '.json';
}

async function readJson(file: string, rel: string): Promise<unknown> {
  const text = await readFile(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new DemoError(
      `${rel} is not valid JSON`,
      (err as Error).message,
      `Fix the syntax in ${rel} (no trailing commas or comments).`,
    );
  }
}

async function resolveBodyFile(dir: string, bodyFile: string, rel: string, index: number): Promise<unknown> {
  const abs = path.resolve(dir, bodyFile);
  const relative = path.relative(dir, abs);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new DemoError(
      `${rel}: route #${index} bodyFile "${bodyFile}" is outside the fixtures folder`,
      'bodyFile paths are relative to the fixtures folder and may not leave it.',
      `Move the file inside ${path.basename(dir)}/ and use a relative path like "errors/server-error.json".`,
    );
  }
  if (!existsSync(abs)) {
    throw new DemoError(
      `${rel}: route #${index} bodyFile "${bodyFile}" does not exist`,
      `Looked for ${abs}.`,
      `Create that file, or fix the "bodyFile" path (relative to ${path.basename(dir)}/).`,
    );
  }
  return abs.endsWith('.json') ? readJson(abs, bodyFile) : readFile(abs, 'utf8');
}

export function routeKey(r: Pick<RouteDef, 'method' | 'path' | 'scenario'>): string {
  const p = normalizePath(r.path).replace(/:[^/]+/g, ':');
  return `${r.method} ${p} ${r.scenario ?? ''}`.trimEnd();
}

export async function loadFixtures(dir: string): Promise<LoadedFixtures> {
  if (!existsSync(dir)) {
    return {
      routes: [],
      fileCount: 0,
      warnings: [`Fixtures folder not found: ${dir}. Run "npx ${TOOL_NAME} init" or create it.`],
    };
  }
  const files = await walk(dir);
  const routes: RouteDef[] = [];
  let fileCount = 0;

  for (const rel of files) {
    const segments = rel.split(path.sep);
    const abs = path.join(dir, rel);
    const relPosix = segments.join('/');
    const first = segments[0] as string;

    if (segments.length > 1 && (HTTP_METHODS as readonly string[]).includes(first)) {
      // File-drop: the file content is the response body.
      const body = await readJson(abs, relPosix);
      routes.push({
        method: first as Method,
        path: pathFromFileDrop(segments.slice(1)),
        status: 200,
        headers: {},
        body,
        delay: 0,
        source: relPosix,
        index: 1,
      });
      fileCount++;
      continue;
    }

    const raw = await readJson(abs, relPosix);
    if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { routes?: unknown }).routes)) {
      continue; // plain JSON asset (e.g. a bodyFile target)
    }
    fileCount++;
    const list = (raw as { routes: unknown[] }).routes;
    for (let i = 0; i < list.length; i++) {
      const parsed = routeSchema.safeParse(list[i]);
      if (!parsed.success) {
        const lines = parsed.error.issues
          .map((is) => `  - ${relPosix}: routes[${i}] (route #${i + 1}) ${formatPath(is.path)} — ${is.message}`)
          .join('\n');
        throw new DemoError(
          `Invalid sample response in ${relPosix}`,
          `\n${lines}`,
          `Edit route #${i + 1} in ${relPosix}. Allowed keys: method, path, status, headers, body, bodyFile, delay, scenario.`,
        );
      }
      const r = parsed.data;
      const body = r.bodyFile ? await resolveBodyFile(dir, r.bodyFile, relPosix, i + 1) : r.body;
      routes.push({
        method: r.method,
        path: normalizePath(r.path),
        status: r.status,
        headers: r.headers,
        body,
        delay: r.delay,
        ...(r.scenario ? { scenario: r.scenario } : {}),
        source: relPosix,
        index: i + 1,
      });
    }
  }

  const warnings: string[] = [];
  const seen = new Map<string, RouteDef>();
  for (const r of routes) {
    const key = routeKey(r);
    const prev = seen.get(key);
    if (prev) {
      warnings.push(
        `Duplicate route ${r.method} ${r.path}${r.scenario ? ` (scenario "${r.scenario}")` : ''}: ` +
          `${prev.source} #${prev.index} and ${r.source} #${r.index}. The first one is used.`,
      );
    } else seen.set(key, r);
  }
  return { routes, warnings, fileCount };
}

/** Calls onChange (debounced) when anything under dir changes. Returns a stop function. */
export function watchFixtures(dir: string, onChange: () => void): () => void {
  if (!existsSync(dir)) return () => {};
  let timer: NodeJS.Timeout | undefined;
  let watcher: ReturnType<typeof watch> | undefined;
  try {
    watcher = watch(dir, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(onChange, 100);
    });
    watcher.on('error', () => {});
  } catch {
    return () => {};
  }
  return () => {
    clearTimeout(timer);
    watcher?.close();
  };
}
