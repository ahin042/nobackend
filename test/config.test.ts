import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigNotFoundError, loadConfig, parseConfig } from '../src/config.js';
import { DemoError } from '../src/errors.js';

describe('parseConfig', () => {
  it('fills defaults from an almost empty config', () => {
    const c = parseConfig({ apiEnvVar: 'VITE_API_URL' }, 'x.json');
    expect(c).toMatchObject({ port: 4010, host: '127.0.0.1', basePath: '/api', fixturesDir: 'demo', target: null, unmatched: '404', cors: true, apiEnvVar: 'VITE_API_URL' });
  });

  it('normalizes a trailing slash in basePath', () => {
    expect(parseConfig({ basePath: '/api/' }, 'x.json').basePath).toBe('/api');
  });

  it('names the file, the field and the reason on errors', () => {
    try {
      parseConfig({ port: 'abc', unmatched: 'maybe' }, 'my.config.json');
      expect.unreachable();
    } catch (e) {
      const err = e as DemoError;
      expect(err).toBeInstanceOf(DemoError);
      expect(err.reason).toContain('my.config.json: port');
      expect(err.reason).toContain('my.config.json: unmatched');
      expect(err.fix).toMatch(/Edit/);
    }
  });

  it('rejects unknown keys (typo protection)', () => {
    expect(() => parseConfig({ prot: 1 }, 'x.json')).toThrow(DemoError);
  });

  it('rejects a bad target URL and bad env var name', () => {
    expect(() => parseConfig({ target: 'not a url' }, 'x.json')).toThrow();
    expect(() => parseConfig({ apiEnvVar: '1BAD' }, 'x.json')).toThrow();
  });
});

describe('loadConfig', () => {
  it('throws ConfigNotFoundError when missing', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-'));
    await expect(loadConfig(undefined, dir)).rejects.toBeInstanceOf(ConfigNotFoundError);
  });

  it('explains invalid JSON', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-'));
    await writeFile(path.join(dir, 'demo-mode.config.json'), '{ "port": 1, }');
    await expect(loadConfig(undefined, dir)).rejects.toThrow(/not valid JSON/);
  });

  it('loads a valid file and sets root', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-'));
    await writeFile(path.join(dir, 'demo-mode.config.json'), '{"apiEnvVar":"API_URL"}');
    const l = await loadConfig(undefined, dir);
    expect(l.root).toBe(dir);
    expect(l.config.port).toBe(4010);
  });
});
