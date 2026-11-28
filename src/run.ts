import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, type DemoConfig } from './config.js';
import { INSPECT_PATH, MODE_ENV_VAR, TOOL_NAME } from './constants.js';
import { DemoError } from './errors.js';
import { DemoServer, resolveFixturesDir } from './server.js';
import { decide, findExistingApiValue, isCI, isExternalHost } from './safety.js';

export interface Output {
  log: (msg: string) => void;
  warn: (msg: string) => void;
}

export const consoleOutput: Output = {
  log: (m) => console.log(m),
  warn: (m) => console.error(m),
};

export interface RunOptions {
  mode: 'start' | 'run';
  cwd: string;
  configPath?: string | undefined;
  port?: number | undefined;
  host?: string | undefined;
  scenario?: string | undefined;
  force?: boolean | undefined;
  verbose?: boolean | undefined;
  /** Command to run (the part after "--"). Empty = auto-detect the dev script. */
  command?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  out?: Output | undefined;
}

/** Quotes args that contain spaces or shell characters so they survive `shell: true`. */
export function joinArgs(args: string[]): string {
  return args.map((a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)).join(' ');
}

export function detectPackageManager(root: string): 'npm' | 'pnpm' | 'yarn' | 'bun' {
  if (existsSync(path.join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(path.join(root, 'yarn.lock'))) return 'yarn';
  if (existsSync(path.join(root, 'bun.lockb')) || existsSync(path.join(root, 'bun.lock'))) return 'bun';
  return 'npm';
}

/** Uses the given command, or falls back to the package.json "dev" (then "start") script. */
export async function resolveCommand(root: string, explicit: string | undefined): Promise<string> {
  if (explicit && explicit.trim() !== '') return explicit;
  const pkgFile = path.join(root, 'package.json');
  const hint = `Pass the command yourself: ${TOOL_NAME} run -- npm run dev`;
  if (!existsSync(pkgFile)) {
    throw new DemoError('No command to run', `There is no command after "--" and no package.json in ${root}.`, hint);
  }
  let scripts: Record<string, string> = {};
  try {
    scripts = (JSON.parse(await readFile(pkgFile, 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {};
  } catch {
    throw new DemoError('Could not read package.json', `${pkgFile} is not valid JSON.`, 'Fix package.json, or ' + hint.toLowerCase());
  }
  const script = scripts.dev ? 'dev' : scripts.start ? 'start' : undefined;
  if (!script) {
    throw new DemoError('No command to run', 'package.json has no "dev" or "start" script.', hint);
  }
  const pm = detectPackageManager(root);
  return pm === 'yarn' ? `yarn ${script}` : `${pm} run ${script}`;
}

function terminate(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill(signal);
  }
}

/** Runs the command, forwards termination signals, resolves with its exit code. */
export function runChild(command: string, env: NodeJS.ProcessEnv, cwd: string, out: Output): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(command, { shell: true, stdio: 'inherit', env, cwd });
    let killTimer: NodeJS.Timeout | undefined;

    const forward = (signal: NodeJS.Signals) => {
      terminate(child, signal);
      killTimer ??= setTimeout(() => terminate(child, 'SIGKILL'), 5000);
    };
    // In a terminal Ctrl+C already reaches the child (same process group); forward it only when it does not.
    const onInt = () => {
      if (!process.stdin.isTTY) forward('SIGINT');
    };
    const onTerm = () => forward('SIGTERM');
    process.on('SIGINT', onInt);
    process.on('SIGTERM', onTerm);
    process.on('SIGHUP', onTerm);
    const cleanup = () => {
      clearTimeout(killTimer);
      process.off('SIGINT', onInt);
      process.off('SIGTERM', onTerm);
      process.off('SIGHUP', onTerm);
    };

    child.on('error', (err) => {
      cleanup();
      out.warn(new DemoError(`Could not start "${command}"`, err.message, 'Check that the command exists and is spelled correctly.').format());
      resolve(127);
    });
    child.on('exit', (code, signal) => {
      cleanup();
      resolve(code ?? (signal ? 128 + (os.constants.signals[signal] ?? 0) : 1));
    });
  });
}

function waitForSignal(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      process.off('SIGINT', done);
      process.off('SIGTERM', done);
      resolve();
    };
    process.on('SIGINT', done);
    process.on('SIGTERM', done);
  });
}

export function printUnmatched(out: Output, config: DemoConfig, info: { method: string; path: string; file: string; command: string }): void {
  out.warn(
    `✗ No sample for ${info.method} ${config.basePath}${info.path}\n` +
      `  Create this file: ${info.file}\n` +
      `  Or run:           ${info.command}`,
  );
}

/** Implements `demo-mode start` and `demo-mode run`. Returns the process exit code. */
export async function runDemo(opts: RunOptions): Promise<number> {
  const out = opts.out ?? consoleOutput;
  const env = opts.env ?? process.env;
  const loaded = await loadConfig(opts.configPath, opts.cwd);
  const config: DemoConfig = {
    ...loaded.config,
    ...(opts.port !== undefined ? { port: opts.port } : {}),
    ...(opts.host !== undefined ? { host: opts.host } : {}),
  };
  const root = loaded.root;

  const existing = await findExistingApiValue(env, root, config.apiEnvVar);
  const decision = decide({
    demoMode: env[MODE_ENV_VAR],
    nodeEnv: env.NODE_ENV,
    hasRealApiUrl: existing.found,
    force: opts.force ?? false,
  });

  if (decision.action === 'block') {
    const production = decision.code === 'production';
    out.warn(
      new DemoError(
        production ? 'Demo mode will not start: NODE_ENV=production' : `Demo mode will not start: invalid ${MODE_ENV_VAR}`,
        decision.reason,
        production
          ? 'Demo mode is for local development only. Run your dev command without NODE_ENV=production; production builds are never touched by this tool.'
          : `Set ${MODE_ENV_VAR}=on, ${MODE_ENV_VAR}=off, or remove it.`,
      ).format(),
    );
    return 1;
  }

  const command = opts.mode === 'run' ? await resolveCommand(root, opts.command) : undefined;

  if (decision.action === 'skip') {
    if (decision.code === 'real-url') {
      out.log(
        `Demo mode skipped: ${config.apiEnvVar} is already set (${existing.source}). Running your app with the real API. Use --force to override.`,
      );
    } else {
      out.log(`Demo mode skipped: ${decision.reason}`);
    }
    return command ? runChild(command, env, root, out) : 0;
  }

  const server = new DemoServer({
    config,
    fixturesDir: resolveFixturesDir(root, config),
    ...(opts.scenario ? { scenario: opts.scenario } : {}),
    log: (m) => out.log(m),
    onUnmatched: (() => {
      const seen = new Set<string>();
      return (info) => {
        const key = `${info.method} ${info.path}`;
        if (seen.has(key)) return;
        seen.add(key);
        printUnmatched(out, config, info);
      };
    })(),
    ...(opts.verbose ? { onRequest: (r) => out.log(`  ${r.method} ${r.path} → ${r.status}${r.matched ? '' : ' (no sample)'}`) } : {}),
  });
  await server.listen();

  const portNote = server.port !== config.port && config.port !== 0 ? ` (port ${config.port} was busy)` : '';
  const ci = isCI(env) ? ' [CI]' : '';
  const scenarioNote = opts.scenario ? ` · scenario "${opts.scenario}"` : '';
  out.log(`▶ Demo mode ON${ci} — sample API responses, no backend needed${decision.code === 'forced' ? ' (--force: real address overridden)' : ''}`);
  out.log(
    `  ${server.apiUrl}${portNote} · ${server.routes.length} routes${scenarioNote}` +
      (command ? ` → ${config.apiEnvVar}` : ` · set ${config.apiEnvVar} to this address`),
  );
  out.log(`  Inspect: ${server.url}${INSPECT_PATH}`);
  for (const w of server.warnings) out.warn(`⚠ ${w}`);
  if (isExternalHost(config.host)) {
    out.warn(`⚠ Listening on ${config.host}: other devices on your network can reach this server. Use it only for phones/emulators.`);
  }

  try {
    if (command) {
      return await runChild(command, { ...env, [config.apiEnvVar]: server.apiUrl }, root, out);
    }
    await waitForSignal();
    return 0;
  } finally {
    await server.close();
  }
}
