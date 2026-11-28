import { describe, expect, it } from 'vitest';
import type { RouteDef } from '../src/fixtures.js';
import { Router, render } from '../src/router.js';

const r = (over: Partial<RouteDef> & Pick<RouteDef, 'path'>): RouteDef => ({
  method: 'GET', status: 200, headers: {}, body: undefined, delay: 0, source: 't.json', index: 1, ...over,
});

describe('Router', () => {
  it('matches static paths and ignores trailing slash', () => {
    const router = new Router([r({ path: '/books' })]);
    expect(router.match('GET', '/books')).toBeDefined();
    expect(router.match('GET', '/books/')).toBeDefined();
    expect(router.match('GET', '/other')).toBeUndefined();
    expect(router.match('POST', '/books')).toBeUndefined();
  });

  it('extracts and decodes path variables', () => {
    const m = new Router([r({ path: '/books/:id' })]).match('GET', '/books/a%20b');
    expect(m?.params).toEqual({ id: 'a b' });
  });

  it('prefers the static route over a variable route regardless of order', () => {
    const router = new Router([r({ path: '/books/:id', index: 1 }), r({ path: '/books/error', status: 500, index: 2 })]);
    expect(router.match('GET', '/books/error')?.route.status).toBe(500);
    expect(router.match('GET', '/books/7')?.route.status).toBe(200);
  });

  it('uses the scenario route first, then falls back to the default route', () => {
    const router = new Router([
      r({ path: '/books', body: ['a'] }),
      r({ path: '/books', scenario: 'empty', body: [] }),
      r({ path: '/users', body: ['u'] }),
    ]);
    expect(router.match('GET', '/books', 'empty')?.route.body).toEqual([]);
    expect(router.match('GET', '/users', 'empty')?.route.body).toEqual(['u']);
    expect(router.match('GET', '/books')?.route.body).toEqual(['a']);
  });

  it('never matches a scenario-only route without that scenario', () => {
    const router = new Router([r({ path: '/books', scenario: 'empty' })]);
    expect(router.match('GET', '/books')).toBeUndefined();
    expect(router.match('GET', '/books', 'other')).toBeUndefined();
  });

  it('answers HEAD from a GET route', () => {
    expect(new Router([r({ path: '/a' })]).match('HEAD', '/a')).toBeDefined();
  });
});

describe('render', () => {
  it('substitutes params and query as strings, deeply, including headers', () => {
    const out = render(
      r({ path: '/b/:id', headers: { Location: '/b/{{params.id}}' }, body: { id: '{{params.id}}', list: ['p{{ query.page }}'], n: 1 } }),
      { params: { id: '7' }, query: { page: '2' } },
    );
    expect(out.body).toEqual({ id: '7', list: ['p2'], n: 1 });
    expect(out.headers.Location).toBe('/b/7');
  });

  it('replaces unknown variables with an empty string', () => {
    expect(render(r({ path: '/x', body: 'a{{query.nope}}b' }), { params: {}, query: {} }).body).toBe('ab');
  });
});
