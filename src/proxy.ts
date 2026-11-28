import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';

export interface ProxyResult {
  status: number;
  headers: Record<string, string | string[]>;
  body: Buffer;
}

export class ProxyError extends Error {}

export async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

const SKIP_REQUEST = new Set(['host', 'connection', 'content-length', 'accept-encoding', 'transfer-encoding']);
const SKIP_RESPONSE = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie']);

/** Sends one request to the real backend. `target` is the backend's API base URL. */
export async function forward(opts: {
  target: string;
  method: string;
  pathAndQuery: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
}): Promise<ProxyResult> {
  const headers: Record<string, string> = { 'accept-encoding': 'identity' };
  for (const [k, v] of Object.entries(opts.headers)) {
    if (v === undefined || SKIP_REQUEST.has(k.toLowerCase())) continue;
    headers[k] = Array.isArray(v) ? v.join(', ') : v;
  }
  const url = opts.target.replace(/\/+$/, '') + opts.pathAndQuery;
  const hasBody = !['GET', 'HEAD'].includes(opts.method.toUpperCase()) && opts.body.length > 0;
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method,
      headers,
      redirect: 'manual',
      ...(hasBody ? { body: new Uint8Array(opts.body) } : {}),
    });
  } catch (err) {
    throw new ProxyError(`Could not reach ${opts.target}: ${(err as Error).cause ? String((err as Error).cause) : (err as Error).message}`);
  }
  const out: Record<string, string | string[]> = {};
  res.headers.forEach((v, k) => {
    if (!SKIP_RESPONSE.has(k.toLowerCase())) out[k] = v;
  });
  const cookies = res.headers.getSetCookie();
  if (cookies.length) out['set-cookie'] = cookies;
  return { status: res.status, headers: out, body: Buffer.from(await res.arrayBuffer()) };
}
