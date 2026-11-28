import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const EXAMPLE_DIR = join(process.cwd(), 'examples', 'vite-react-books');

export interface Running {
  url: string;
  stop(): Promise<void>;
}

/** Start the example the way a user would and wait until the app answers. */
export async function startExample(args: string[], port: number, env: NodeJS.ProcessEnv = {}): Promise<Running> {
  if (existsSync(join(EXAMPLE_DIR, '.env'))) throw new Error('examples/vite-react-books must not contain a .env file');
  const child: ChildProcess = spawn(args[0]!, args.slice(1), {
    cwd: EXAMPLE_DIR,
    env: { ...process.env, PORT: String(port), ...env },
    stdio: 'ignore',
    detached: process.platform !== 'win32',
    shell: process.platform === 'win32',
  });
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(300);
  }
  return {
    url,
    async stop() {
      try {
        if (process.platform === 'win32') child.kill();
        else process.kill(-child.pid!, 'SIGINT');
      } catch {
        /* already gone */
      }
      await sleep(500);
    },
  };
}
