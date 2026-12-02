#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import payload from './lib/runtime-payload.cjs';
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resources = process.argv[2];
const result = resources ? await payload.verifyPayload(path.resolve(resources)) : await payload.verifySource(path.join(project, 'app'));
if (resources) await payload.verifyBackendPayload(path.resolve(resources));
console.log(JSON.stringify({ scope: resources ? 'runtime-payload' : 'source', ...result }, null, 2));
