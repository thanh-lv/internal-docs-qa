import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildApp } from './app.js';
import { loadConfig, loadDotEnv } from './config.js';
import { createProvider, createStore } from './container.js';
import { ingestDocument } from './ingest.js';

loadDotEnv();
const config = loadConfig();
const llm = createProvider(config);
const store = createStore(config);
await store.init();

// With the in-memory store, load the sample documents so the demo works out of the box.
if (!config.DATABASE_URL && process.env.SEED_SAMPLES !== 'false') {
  const dir = path.resolve('docs-sample');
  for (const file of (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.md'))) {
    const content = await readFile(path.join(dir, file), 'utf8');
    const team = content.match(/^team:\s*(\S+)/m)?.[1] ?? 'general';
    const title = content.match(/^#\s+(.+)/m)?.[1] ?? file;
    await ingestDocument({ id: file.replace(/\.md$/, ''), title, team, content: content.replace(/^team:.*$/m, '') }, llm, store);
  }
}

const app = buildApp({ config, llm, store });

const shutdown = async () => {
  await app.close();
  await store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.PORT, host: '0.0.0.0' });
app.log.info(`provider=${llm.name} store=${config.DATABASE_URL ? 'pgvector' : 'memory'}`);
