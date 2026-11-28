#!/usr/bin/env node
import path from 'node:path';
import { cac } from 'cac';
import pkg from '../package.json' with { type: 'json' };
import { loadConfig } from './config.js';
import { CONFIG_FILE, TOOL_NAME } from './constants.js';
import { DemoError } from './errors.js';
import { loadFixtures } from './fixtures.js';
import { isCI } from './safety.js';
import { consoleOutput, joinArgs, runDemo } from './run.js';
import { resolveFixturesDir } from './server.js';

interface Flags {
  config?: string;
  port?: number;
  host?: string;
  scenario?: string;
  force?: boolean;
  yes?: boolean;
  verbose?: boolean;
  target?: string;
}

const cwd = process.cwd();

async function cmdList(flags: Flags): Promise<number> {
  const { config, root } = await loadConfig(flags.config, cwd);
  const { routes, warnings } = await loadFixtures(resolveFixturesDir(root, config));
  if (routes.length === 0) {
    console.log(`No routes yet. Add one with: npx ${TOOL_NAME} add GET /books`);
  } else {
    const rows = [['METHOD', 'PATH', 'STATUS', 'SCENARIO', 'FILE'], ...routes.map((r) => [r.method, config.basePath + r.path, String(r.status), r.scenario ?? '-', r.source])];
    const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => (r[i] as string).length)));
    for (const r of rows) console.log(r.map((c, i) => c.padEnd(widths[i] as number)).join('  ').trimEnd());
  }
  for (const w of warnings) console.error(`⚠ ${w}`);
  return 0;
}

async function cmdValidate(flags: Flags): Promise<number> {
  const { config, root, file } = await loadConfig(flags.config, cwd);
  const { routes, warnings, fileCount } = await loadFixtures(resolveFixturesDir(root, config));
  for (const w of warnings) console.error(`⚠ ${w}`);
  console.log(`✓ ${path.relative(cwd, file) || CONFIG_FILE} and ${fileCount} sample file(s) are valid · ${routes.length} routes${isCI(process.env) ? ' [CI]' : ''}`);
  return 0;
}

async function main(): Promise<number> {
  // Everything after "--" is the app command; keep it away from the option parser.
  const argv = process.argv.slice(2);
  const dd = argv.indexOf('--');
  const own = dd === -1 ? argv : argv.slice(0, dd);
  const rest = dd === -1 ? [] : argv.slice(dd + 1);
  const command = rest.length ? joinArgs(rest) : undefined;

  const cli = cac(TOOL_NAME);
  const common = (c: ReturnType<typeof cli.command>) =>
    c
      .option('--config <path>', `Path to ${CONFIG_FILE}`)
      .option('--verbose', 'Show stack traces and every request');

  let code = 0;
  const run = (fn: (flags: Flags) => Promise<number>) => async (flags: Flags) => {
    code = await fn(flags);
  };
  const server = (mode: 'start' | 'run') =>
    run((f) =>
      runDemo({
        mode, cwd, configPath: f.config, port: f.port, host: f.host, scenario: f.scenario, force: f.force, verbose: f.verbose, command,
      }),
    );

  common(cli.command('start', 'Start only the demo server (run your app yourself)'))
    .option('--port <port>', 'Preferred port (next free one is used if busy)')
    .option('--host <host>', 'Interface to listen on (default 127.0.0.1)')
    .option('--scenario <name>', 'Use the routes of this scenario first')
    .option('--force', 'Override a real API address (never overrides NODE_ENV=production)')
    .action(server('start'));

  common(cli.command('run', 'Start the demo server, then run your app with the API address set. Usage: run [-- <command>]'))
    .option('--port <port>', 'Preferred port (next free one is used if busy)')
    .option('--host <host>', 'Interface to listen on (default 127.0.0.1)')
    .option('--scenario <name>', 'Use the routes of this scenario first')
    .option('--force', 'Override a real API address (never overrides NODE_ENV=production)')
    .option('-y, --yes', 'Do not ask questions')
    .action(server('run'));

  common(cli.command('list', 'List registered routes')).action(run(cmdList));
  common(cli.command('validate', 'Check the config and sample files, then exit (for CI)')).action(run(cmdValidate));

  cli.help();
  cli.version(pkg.version);

  let verbose = false;
  try {
    cli.parse(['node', TOOL_NAME, ...own], { run: false });
    verbose = Boolean((cli.options as Flags).verbose);
    if (!cli.matchedCommand) {
      if (own.length > 0 && !own[0]!.startsWith('-')) {
        throw new DemoError(`Unknown command "${own[0]}"`, `${TOOL_NAME} does not have that command.`, `Run "${TOOL_NAME} --help" to see the commands.`);
      }
      if (!cli.options.help && !cli.options.version) cli.outputHelp();
      return 0;
    }
    await cli.runMatchedCommand();
    return code;
  } catch (err) {
    if (err instanceof DemoError) {
      consoleOutput.warn(err.format());
      if (verbose && err.stack) consoleOutput.warn(err.stack);
      return err.exitCode;
    }
    const e = err as Error;
    consoleOutput.warn(`✗ ${e.message}\n  Why: unexpected error\n  Fix: re-run with --verbose and report it at the project's issue tracker.`);
    if (verbose || process.argv.includes('--verbose')) consoleOutput.warn(e.stack ?? '');
    return 1;
  }
}

main().then((code) => {
  process.exitCode = code;
});
