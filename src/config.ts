import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { CONFIG_FILE, DEFAULT_PORT, TOOL_NAME } from './constants.js';
import { DemoError, formatPath } from './errors.js';

const basePathSchema = z
  .string()
  .refine((v) => v === '' || v.startsWith('/'), { message: 'must be empty or start with "/" (example: "/api")' })
  .transform((v) => v.replace(/\/+$/, ''));

export const configSchema = z
  .object({
    $schema: z.string().optional(),
    port: z.number().int().min(0).max(65535).default(DEFAULT_PORT).describe('Preferred port. If busy, the next free port is used.'),
    host: z.string().min(1).default('127.0.0.1').describe('Interface to listen on. Keep 127.0.0.1 unless a phone/emulator must connect.'),
    basePath: basePathSchema.default('/api').describe('URL prefix the app calls, e.g. /api.'),
    apiEnvVar: z
      .string()
      .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'must be a valid environment variable name')
      .default('API_URL')
      .describe('Environment variable your app reads its API base URL from.'),
    fixturesDir: z.string().min(1).default('demo').describe('Folder with sample responses.'),
    target: z.url().nullable().default(null).describe('Real backend URL. Used by `record` and unmatched: "proxy" only.'),
    unmatched: z.enum(['404', 'proxy']).default('404').describe('What to do with unregistered routes.'),
    cors: z.boolean().default(true).describe('Answer CORS preflight and add CORS headers.'),
  })
  .strict();

export type DemoConfig = z.output<typeof configSchema>;
export type DemoConfigInput = z.input<typeof configSchema>;

export interface LoadedConfig {
  config: DemoConfig;
  /** Project root = folder containing the config file. */
  root: string;
  file: string;
  /** True when no config file existed and defaults are used. */
  fromDefaults: boolean;
}

export class ConfigNotFoundError extends DemoError {
  constructor(file: string) {
    super(
      `Config file not found: ${file}`,
      `${TOOL_NAME} needs ${CONFIG_FILE} to know which env var your app reads.`,
      `Run "npx ${TOOL_NAME} init" in your project folder, or pass --config <path>.`,
    );
  }
}

export function formatZodIssues(file: string, error: z.ZodError, label = ''): string {
  return error.issues.map((i) => `  - ${file}: ${label}${formatPath(i.path)} — ${i.message}`).join('\n');
}

export function parseConfig(raw: unknown, file: string): DemoConfig {
  const result = configSchema.safeParse(raw);
  if (!result.success) {
    throw new DemoError(
      `Invalid config in ${file}`,
      `\n${formatZodIssues(file, result.error)}`,
      `Edit ${file} to fix the entries above (editors autocomplete with "$schema": "./node_modules/${TOOL_NAME}/schema.json").`,
    );
  }
  return result.data;
}

export async function loadConfig(configPath: string | undefined, cwd: string): Promise<LoadedConfig> {
  const file = path.resolve(cwd, configPath ?? CONFIG_FILE);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ConfigNotFoundError(file);
    throw err;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new DemoError(
      `${file} is not valid JSON`,
      (err as Error).message,
      'Fix the syntax (trailing commas and comments are not allowed in JSON).',
    );
  }
  return { config: parseConfig(raw, file), root: path.dirname(file), file, fromDefaults: false };
}

export function defaultConfig(root: string): LoadedConfig {
  return { config: configSchema.parse({}), root, file: path.join(root, CONFIG_FILE), fromDefaults: true };
}
