import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { configSchema, loadConfig, ConfigNotFoundError } from './config.js';
import { CONFIG_FILE, HTTP_METHODS, TOOL_NAME } from './constants.js';
import { DemoError } from './errors.js';
import { fileDropPath } from './fixtures.js';
import { consoleOutput, type Output } from './run.js';

export type Framework = 'next' | 'expo' | 'cra' | 'vite' | 'unknown';

export const FRAMEWORKS: Record<Framework, { label: string; envVar: string }> = {
  next: { label: 'Next.js', envVar: 'NEXT_PUBLIC_API_URL' },
  expo: { label: 'Expo', envVar: 'EXPO_PUBLIC_API_URL' },
  cra: { label: 'Create React App', envVar: 'REACT_APP_API_URL' },
  vite: { label: 'Vite', envVar: 'VITE_API_URL' },
  unknown: { label: 'unknown framework', envVar: 'API_URL' },
};

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  [key: string]: unknown;
}

export function detectFramework(pkg: PackageJson | undefined): Framework {
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  if ('next' in deps) return 'next';
  if ('expo' in deps) return 'expo';
  if ('react-scripts' in deps) return 'cra';
  if ('vite' in deps) return 'vite';
  return 'unknown';
}

export const EXAMPLE_FIXTURE = {
  routes: [
    {
      method: 'GET',
      path: '/example',
      body: {
        message: 'Hello from demo-mode sample data',
        items: [
          { id: 1, name: 'First sample item' },
          { id: 2, name: 'Second sample item' },
        ],
      },
    },
  ],
};

export type Ask = (question: string) => Promise<boolean>;

/** Asks a yes/no question in the terminal (default yes). Without a terminal it answers no. */
export const askInTerminal: Ask = async (question) => {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(`${question} (Y/n) `)).trim().toLowerCase();
    return answer === '' || answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
};

export interface InitOptions {
  cwd: string;
  /** Answer yes to every question. */
  yes?: boolean | undefined;
  /** Do not offer to add the dev:demo script. */
  skipScripts?: boolean | undefined;
  ask?: Ask;
  out?: Output | undefined;
}

export interface InitResult {
  framework: Framework;
  apiEnvVar: string;
  created: string[];
  existing: string[];
  scriptAdded: boolean;
}

async function readPackageJson(file: string): Promise<{ pkg: PackageJson; indent: string } | undefined> {
  if (!existsSync(file)) return undefined;
  const text = await readFile(file, 'utf8');
  try {
    return { pkg: JSON.parse(text) as PackageJson, indent: /^([ \t]+)"/m.exec(text)?.[1] ?? '  ' };
  } catch {
    throw new DemoError('Could not read package.json', `${file} is not valid JSON.`, 'Fix the syntax in package.json, then run init again.');
  }
}

export async function runInit(opts: InitOptions): Promise<InitResult> {
  const out = opts.out ?? consoleOutput;
  const ask = opts.ask ?? askInTerminal;
  const pkgFile = path.join(opts.cwd, 'package.json');
  const loaded = await readPackageJson(pkgFile);
  const framework = detectFramework(loaded?.pkg);
  const { label, envVar } = FRAMEWORKS[framework];
  const result: InitResult = { framework, apiEnvVar: envVar, created: [], existing: [], scriptAdded: false };

  if (!loaded) out.log(`! No package.json here, so the framework is unknown. Using ${envVar}.`);
  else out.log(`✓ Detected ${label} → your app should read its API address from ${envVar}`);

  const write = async (rel: string, content: string) => {
    const abs = path.join(opts.cwd, rel);
    if (existsSync(abs)) {
      result.existing.push(rel);
      out.log(`• ${rel} already exists, left untouched`);
      return;
    }
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content);
    result.created.push(rel);
    out.log(`✓ Created ${rel}`);
  };

  await write(CONFIG_FILE, JSON.stringify({ apiEnvVar: envVar }, null, 2) + '\n');
  const defaults = configSchema.parse({});
  await write(`${defaults.fixturesDir}/example.json`, JSON.stringify(EXAMPLE_FIXTURE, null, 2) + '\n');

  if (loaded && !opts.skipScripts) {
    const scripts = loaded.pkg.scripts ?? {};
    const base = scripts.dev ?? scripts.start;
    if (scripts['dev:demo']) {
      out.log('• package.json already has "dev:demo", left untouched');
    } else if (!base) {
      out.log(`• No "dev" or "start" script found, so "dev:demo" was not added. Use: npx ${TOOL_NAME} run -- <your dev command>`);
    } else {
      const line = `${TOOL_NAME} run -- ${base}`;
      const yes = opts.yes ? true : await ask(`Add "dev:demo": "${line}" to package.json scripts?`);
      if (yes) {
        loaded.pkg.scripts = { ...scripts, 'dev:demo': line };
        await writeFile(pkgFile, JSON.stringify(loaded.pkg, null, loaded.indent) + '\n');
        result.scriptAdded = true;
        out.log('✓ Added "dev:demo" to package.json');
      } else {
        out.log(`• Skipped. Add it later with: npx ${TOOL_NAME} init --yes, or run: npx ${TOOL_NAME} run`);
      }
    }
  }
  return result;
}

export interface AddResult {
  file: string;
  created: boolean;
}

/** Creates an empty sample file for METHOD /path at the right place. Never overwrites. */
export async function addRoute(cwd: string, configPath: string | undefined, methodArg: string, routePath: string): Promise<AddResult> {
  const method = methodArg.toUpperCase();
  if (!(HTTP_METHODS as readonly string[]).includes(method)) {
    throw new DemoError(`Unknown HTTP method "${methodArg}"`, `Supported methods: ${HTTP_METHODS.join(', ')}.`, `Example: ${TOOL_NAME} add GET /books`);
  }
  if (!routePath.startsWith('/')) {
    throw new DemoError(`Path "${routePath}" must start with "/"`, 'Paths are written like URLs, relative to your API base path.', `Example: ${TOOL_NAME} add ${method} /books/:id`);
  }
  let root = cwd;
  let fixturesDir = configSchema.parse({}).fixturesDir;
  try {
    const loaded = await loadConfig(configPath, cwd);
    root = loaded.root;
    fixturesDir = loaded.config.fixturesDir;
  } catch (err) {
    if (!(err instanceof ConfigNotFoundError) || configPath) throw err;
  }
  const rel = `${fixturesDir.replace(/\/+$/, '')}/${fileDropPath(method, routePath)}`;
  const abs = path.resolve(root, rel);
  if (existsSync(abs)) return { file: rel, created: false };
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, '{}\n');
  return { file: rel, created: true };
}
