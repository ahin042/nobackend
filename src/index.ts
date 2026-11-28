import type { DemoConfigInput } from './config.js';

export { configSchema } from './config.js';
export type { DemoConfig, DemoConfigInput } from './config.js';

/** Identity helper that gives editors type checking for the config object. */
export function defineConfig(config: DemoConfigInput): DemoConfigInput {
  return config;
}
