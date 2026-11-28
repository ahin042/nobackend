/**
 * All "should demo mode be on?" logic lives here, so it can be reviewed and tested in one place.
 * This module never modifies app code or build output; env vars are only given to the child process (see run.ts).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'dotenv';
import { MODE_ENV_VAR } from './constants.js';

export type DecisionCode = 'production' | 'invalid-mode' | 'off' | 'on' | 'auto-empty' | 'real-url' | 'forced';

export interface Decision {
  /** start: turn demo mode on. skip: do not start the demo server (run the app as is). block: refuse and exit non-zero. */
  action: 'start' | 'skip' | 'block';
  code: DecisionCode;
  reason: string;
}

export interface SafetyInput {
  /** Value of DEMO_MODE (undefined when not set). */
  demoMode: string | undefined;
  /** Value of NODE_ENV. */
  nodeEnv: string | undefined;
  /** True when the API env var already holds a non-empty value (process env or .env files). */
  hasRealApiUrl: boolean;
  /** --force */
  force: boolean;
}

export const DOTENV_FILES = ['.env', '.env.local', '.env.development', '.env.development.local'] as const;

/**
 * Order matters:
 * 1. NODE_ENV=production blocks everything, even with --force or DEMO_MODE=on.
 * 2. DEMO_MODE=off never starts the demo server.
 * 3. DEMO_MODE=on starts it.
 * 4. Otherwise auto: only when the API env var is missing/empty; --force overrides a real value.
 */
export function decide(input: SafetyInput): Decision {
  if (input.nodeEnv === 'production') {
    return {
      action: 'block',
      code: 'production',
      reason: 'NODE_ENV=production. Demo mode never starts in production, and --force cannot override this.',
    };
  }
  const mode = input.demoMode?.trim().toLowerCase();
  if (mode === 'off') {
    return { action: 'skip', code: 'off', reason: `${MODE_ENV_VAR}=off, so demo mode is disabled.` };
  }
  if (mode === 'on') {
    return { action: 'start', code: 'on', reason: `${MODE_ENV_VAR}=on.` };
  }
  if (mode !== undefined && mode !== '' && mode !== 'auto') {
    return {
      action: 'block',
      code: 'invalid-mode',
      reason: `${MODE_ENV_VAR}="${input.demoMode}" is not recognized. Use "on", "off", or leave it unset.`,
    };
  }
  if (!input.hasRealApiUrl) {
    return { action: 'start', code: 'auto-empty', reason: 'The API address is not set, so sample responses are used.' };
  }
  if (input.force) {
    return { action: 'start', code: 'forced', reason: 'A real API address is set, but --force overrides it.' };
  }
  return {
    action: 'skip',
    code: 'real-url',
    reason: 'A real API address is already set, so demo mode is skipped. (Use --force to override.)',
  };
}

export function isCI(env: NodeJS.ProcessEnv): boolean {
  const v = env.CI?.toLowerCase();
  return v === 'true' || v === '1';
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/** True when the server would be reachable from other machines. */
export function isExternalHost(host: string): boolean {
  return !LOCAL_HOSTS.has(host);
}

export interface ApiValueLookup {
  found: boolean;
  /** Where a non-empty value was found: "environment" or a .env file name. The value itself is never returned. */
  source?: string;
}

/**
 * Checks whether `key` has a non-empty value in the process env or in the project's .env files.
 * Only this one key is looked at; no other values are kept, printed or saved.
 */
export async function findExistingApiValue(env: NodeJS.ProcessEnv, root: string, key: string): Promise<ApiValueLookup> {
  if ((env[key] ?? '').trim() !== '') return { found: true, source: 'environment' };
  for (const name of DOTENV_FILES) {
    const file = path.join(root, name);
    if (!existsSync(file)) continue;
    let parsed: Record<string, string>;
    try {
      parsed = parse(await readFile(file, 'utf8'));
    } catch {
      continue;
    }
    if ((parsed[key] ?? '').trim() !== '') return { found: true, source: name };
  }
  return { found: false };
}
