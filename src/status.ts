import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DemoError } from './errors.js';
import { ConfigNotFoundError, loadConfig } from './config.js';
import { CONFIG_FILE, MODE_ENV_VAR } from './constants.js';
import { loadFixtures } from './fixtures.js';
import { detectFramework, FRAMEWORKS, type Framework } from './init.js';
import { detectPackageManager, resolveCommand } from './run.js';
import { decide, findExistingApiValue, type Decision } from './safety.js';
import { resolveFixturesDir } from './server.js';

export interface Status {
  cwd: string;
  hasPackageJson: boolean;
  framework: Framework;
  /** Env var `init` would use for this framework. */
  suggestedEnvVar: string;
  packageManager: string;
  /** What `run` would execute without "--", or null with the reason in devCommandProblem. */
  devCommand: string | null;
  devCommandProblem?: string;
  dependenciesInstalled: boolean;
  config: {
    exists: boolean;
    file: string;
    valid: boolean;
    problem?: string;
    apiEnvVar?: string;
    basePath?: string;
    fixturesDir?: string;
  };
  routes: { count: number; scenarios: string[]; warnings: string[] };
  /** Whether the API env var already has a value. The value itself is never read out. */
  apiAddress?: { set: boolean; source?: string };
  nodeEnv: string | null;
  demoModeEnv: string | null;
  /** What `run` would decide right now. Absent when there is no valid config. */
  decision?: Decision;
}

/** True when node_modules exists here or in a parent folder (workspaces and monorepos hoist it). */
function hasNodeModules(dir: string): boolean {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (existsSync(path.join(d, 'node_modules'))) return true;
    if (path.dirname(d) === d) return false;
  }
}

const messageOf = (err: unknown): string => (err instanceof DemoError ? err.format() : err instanceof Error ? err.message : String(err));

/** Read-only look at the project: nothing is written, no server is started. */
export async function collectStatus(cwd: string, configPath: string | undefined, env: NodeJS.ProcessEnv): Promise<Status> {
  const pkgFile = path.join(cwd, 'package.json');
  let pkg: Parameters<typeof detectFramework>[0];
  if (existsSync(pkgFile)) {
    try {
      pkg = JSON.parse(await readFile(pkgFile, 'utf8'));
    } catch {
      pkg = undefined;
    }
  }
  const framework = detectFramework(pkg);

  const status: Status = {
    cwd,
    hasPackageJson: existsSync(pkgFile),
    framework,
    suggestedEnvVar: FRAMEWORKS[framework].envVar,
    packageManager: detectPackageManager(cwd),
    devCommand: null,
    dependenciesInstalled: hasNodeModules(cwd),
    config: { exists: false, file: path.resolve(cwd, configPath ?? CONFIG_FILE), valid: false },
    routes: { count: 0, scenarios: [], warnings: [] },
    nodeEnv: env.NODE_ENV ?? null,
    demoModeEnv: env[MODE_ENV_VAR] ?? null,
  };

  try {
    status.devCommand = await resolveCommand(cwd, undefined);
  } catch (err) {
    status.devCommandProblem = messageOf(err);
  }

  try {
    const { config, root } = await loadConfig(configPath, cwd);
    status.config = { ...status.config, exists: true, valid: true, apiEnvVar: config.apiEnvVar, basePath: config.basePath, fixturesDir: config.fixturesDir };
    const fixtures = await loadFixtures(resolveFixturesDir(root, config));
    status.routes = {
      count: fixtures.routes.length,
      scenarios: [...new Set(fixtures.routes.flatMap((r) => (r.scenario ? [r.scenario] : [])))],
      warnings: fixtures.warnings,
    };
    const existing = await findExistingApiValue(env, root, config.apiEnvVar);
    status.apiAddress = existing.found ? { set: true, source: existing.source ?? 'unknown' } : { set: false };
    status.decision = decide({ demoMode: env[MODE_ENV_VAR], nodeEnv: env.NODE_ENV, hasRealApiUrl: existing.found, force: false });
  } catch (err) {
    if (!(err instanceof ConfigNotFoundError)) {
      status.config.exists = true;
      status.config.problem = messageOf(err);
    }
  }
  return status;
}
