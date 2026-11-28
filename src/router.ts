import type { Method, RouteDef } from './fixtures.js';
import { normalizePath } from './fixtures.js';

export interface Match {
  route: RouteDef;
  params: Record<string, string>;
}

interface Compiled {
  route: RouteDef;
  segments: string[];
  order: number;
}

const split = (p: string): string[] => normalizePath(p).split('/').filter(Boolean);

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** true when `a` is more specific than `b` (static segment beats :param at the first difference). */
function moreSpecific(a: Compiled, b: Compiled): boolean {
  for (let i = 0; i < a.segments.length; i++) {
    const aStatic = !(a.segments[i] as string).startsWith(':');
    const bStatic = !(b.segments[i] as string).startsWith(':');
    if (aStatic !== bStatic) return aStatic;
  }
  return false; // tie: earlier registration wins
}

export class Router {
  private readonly compiled: Compiled[];

  constructor(routes: RouteDef[]) {
    this.compiled = routes.map((route, order) => ({ route, segments: split(route.path), order }));
  }

  get size(): number {
    return this.compiled.length;
  }

  /**
   * With a scenario, routes of that scenario are tried first, then routes without a scenario.
   * Routes that belong to another scenario never match.
   */
  match(method: string, pathname: string, scenario?: string): Match | undefined {
    const m = method.toUpperCase();
    const methods: string[] = m === 'HEAD' ? ['HEAD', 'GET'] : [m];
    const parts = split(pathname).map(decode);
    for (const meth of methods) {
      if (scenario) {
        const hit = this.find(meth as Method, parts, scenario);
        if (hit) return hit;
      }
      const hit = this.find(meth as Method, parts, undefined);
      if (hit) return hit;
    }
    return undefined;
  }

  private find(method: Method, parts: string[], scenario: string | undefined): Match | undefined {
    let best: Compiled | undefined;
    let bestParams: Record<string, string> = {};
    for (const c of this.compiled) {
      if (c.route.method !== method || c.route.scenario !== scenario) continue;
      if (c.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const seg = c.segments[i] as string;
        if (seg.startsWith(':')) params[seg.slice(1)] = parts[i] as string;
        else if (seg !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (!best || moreSpecific(c, best)) {
        best = c;
        bestParams = params;
      }
    }
    return best ? { route: best.route, params: bestParams } : undefined;
  }
}

const TEMPLATE = /\{\{\s*(params|query)\.([\w-]+)\s*\}\}/g;

export interface TemplateContext {
  params: Record<string, string>;
  query: Record<string, string>;
}

export function substitute(value: unknown, ctx: TemplateContext): unknown {
  if (typeof value === 'string') {
    return value.replace(TEMPLATE, (_m, kind: 'params' | 'query', name: string) => ctx[kind][name] ?? '');
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, ctx));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, ctx)]));
  }
  return value;
}

export function render(route: RouteDef, ctx: TemplateContext) {
  return {
    status: route.status,
    headers: Object.fromEntries(Object.entries(route.headers).map(([k, v]) => [k, String(substitute(v, ctx))])),
    body: substitute(route.body, ctx),
  };
}
