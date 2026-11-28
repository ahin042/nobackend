// Generates schema.json from the zod config schema (run after tsup).
import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { configSchema } from '../dist/index.js';

const schema = z.toJSONSchema(configSchema, { target: 'draft-7', io: 'input' });
writeFileSync(new URL('../schema.json', import.meta.url), JSON.stringify(schema, null, 2) + '\n');
console.log('schema.json written');
