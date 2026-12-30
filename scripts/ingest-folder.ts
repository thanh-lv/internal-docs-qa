/**
 * Ingest every .md / .txt file in a folder into the configured vector store.
 * Usage: npm run ingest -- ./docs-sample
 * A first line like "team: hr" sets the team; otherwise the team is "general".
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, loadDotEnv } from '../src/config.js';
import { createProvider, createStore } from '../src/container.js';
import { ingestDocument } from '../src/ingest.js';
import { costUsd } from '../src/usage.js';

const dir = path.resolve(process.argv[2] ?? 'docs-sample');
loadDotEnv();
const config = loadConfig();
const llm = createProvider(config);
const store = createStore(config);
await store.init();

let tokens = 0;
for (const file of (await readdir(dir)).filter((f) => /\.(md|txt)$/.test(f))) {
  const raw = await readFile(path.join(dir, file), 'utf8');
  const team = raw.match(/^team:\s*(\S+)/m)?.[1] ?? 'general';
  const title = raw.match(/^#\s+(.+)/m)?.[1] ?? file;
  const res = await ingestDocument({ id: file.replace(/\.(md|txt)$/, ''), title, team, content: raw.replace(/^team:.*$/m, '') }, llm, store);
  tokens += res.usage.promptTokens;
  console.log(`✓ ${file} → ${res.id} (${res.chunks} chunks, team=${team})`);
}
console.log(`Embedding tokens: ${tokens}, cost ≈ $${costUsd(llm.embeddingModel, { promptTokens: tokens, completionTokens: 0 }).toFixed(6)}`);
await store.close();
