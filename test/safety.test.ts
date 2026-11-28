import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decide, findExistingApiValue, isCI, isExternalHost, type SafetyInput } from '../src/safety.js';

const base: SafetyInput = { demoMode: undefined, nodeEnv: undefined, hasRealApiUrl: false, force: false };
const d = (over: Partial<SafetyInput>) => decide({ ...base, ...over });

describe('decide', () => {
  it('NODE_ENV=production always blocks, even with --force or DEMO_MODE=on', () => {
    for (const over of [{}, { force: true }, { demoMode: 'on' }, { demoMode: 'on', force: true }, { hasRealApiUrl: true, force: true }]) {
      expect(d({ nodeEnv: 'production', ...over })).toMatchObject({ action: 'block', code: 'production' });
    }
  });

  it('other NODE_ENV values do not block', () => {
    expect(d({ nodeEnv: 'development' }).action).toBe('start');
    expect(d({ nodeEnv: 'test' }).action).toBe('start');
  });

  it('DEMO_MODE=off never starts, not even with --force or an empty API address', () => {
    expect(d({ demoMode: 'off' })).toMatchObject({ action: 'skip', code: 'off' });
    expect(d({ demoMode: 'off', force: true })).toMatchObject({ action: 'skip', code: 'off' });
    expect(d({ demoMode: 'OFF' }).action).toBe('skip');
  });

  it('DEMO_MODE=on starts, even when a real address exists', () => {
    expect(d({ demoMode: 'on' })).toMatchObject({ action: 'start', code: 'on' });
    expect(d({ demoMode: 'on', hasRealApiUrl: true })).toMatchObject({ action: 'start', code: 'on' });
  });

  it('auto mode starts when the API address is missing or empty', () => {
    expect(d({})).toMatchObject({ action: 'start', code: 'auto-empty' });
    expect(d({ demoMode: '' }).code).toBe('auto-empty');
    expect(d({ demoMode: 'auto' }).code).toBe('auto-empty');
  });

  it('auto mode skips when a real address exists, unless --force', () => {
    expect(d({ hasRealApiUrl: true })).toMatchObject({ action: 'skip', code: 'real-url' });
    expect(d({ hasRealApiUrl: true, force: true })).toMatchObject({ action: 'start', code: 'forced' });
  });

  it('rejects unknown DEMO_MODE values', () => {
    expect(d({ demoMode: 'yes' })).toMatchObject({ action: 'block', code: 'invalid-mode' });
  });
});

describe('isCI / isExternalHost', () => {
  it('detects CI', () => {
    expect(isCI({ CI: 'true' })).toBe(true);
    expect(isCI({ CI: '1' })).toBe(true);
    expect(isCI({ CI: 'false' })).toBe(false);
    expect(isCI({})).toBe(false);
  });

  it('flags non-loopback hosts', () => {
    expect(isExternalHost('127.0.0.1')).toBe(false);
    expect(isExternalHost('localhost')).toBe(false);
    expect(isExternalHost('0.0.0.0')).toBe(true);
    expect(isExternalHost('192.168.0.5')).toBe(true);
  });
});

describe('findExistingApiValue', () => {
  const make = async (files: Record<string, string>) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'dm-env-'));
    for (const [n, c] of Object.entries(files)) await writeFile(path.join(dir, n), c);
    return dir;
  };

  it('finds nothing when env and files are empty or missing', async () => {
    const dir = await make({ '.env': 'VITE_API_URL=\nOTHER=x\n' });
    expect(await findExistingApiValue({ VITE_API_URL: '' }, dir, 'VITE_API_URL')).toEqual({ found: false });
  });

  it('finds a value in the process environment', async () => {
    const dir = await make({});
    expect(await findExistingApiValue({ VITE_API_URL: 'https://x.test' }, dir, 'VITE_API_URL')).toEqual({ found: true, source: 'environment' });
  });

  it.each(['.env', '.env.local', '.env.development', '.env.development.local'])('finds a value in %s', async (name) => {
    const dir = await make({ [name]: 'VITE_API_URL="https://x.test"\n' });
    expect(await findExistingApiValue({}, dir, 'VITE_API_URL')).toEqual({ found: true, source: name });
  });

  it('ignores other keys, and never returns the value', async () => {
    const dir = await make({ '.env': 'SECRET=abc\nOTHER_API_URL=https://x.test\n' });
    const r = await findExistingApiValue({}, dir, 'VITE_API_URL');
    expect(r).toEqual({ found: false });
    const hit = await findExistingApiValue({}, await make({ '.env': 'VITE_API_URL=https://x.test' }), 'VITE_API_URL');
    expect(JSON.stringify(hit)).not.toContain('x.test');
  });

  it('ignores files that are not in the allowed list', async () => {
    const dir = await make({ '.env.production': 'VITE_API_URL=https://x.test' });
    expect((await findExistingApiValue({}, dir, 'VITE_API_URL')).found).toBe(false);
  });
});
