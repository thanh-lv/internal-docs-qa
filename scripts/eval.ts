/**
 * Small answer-quality check: for each golden question, did we cite the right
 * document, and did we refuse when the answer is not in the documents?
 * Usage: npm run eval   (uses the provider in .env; mock works offline)
 */
import { readFile } from 'node:fs/promises';
import { loadConfig, loadDotEnv } from '../src/config.js';
import { createProvider } from '../src/container.js';
import { ingestDocument } from '../src/ingest.js';
import { answerQuestion } from '../src/qa.js';
import { InMemoryVectorStore } from '../src/store/memory.js';

interface Case {
  question: string;
  teams: string[];
  expectDocument: string | null; // null = should say it can't find it
}

loadDotEnv();
const config = loadConfig();
const llm = createProvider(config);
const store = new InMemoryVectorStore();
for (const id of ['leave-policy', 'remote-work', 'deployment-runbook', 'it-security']) {
  const raw = await readFile(`docs-sample/${id}.md`, 'utf8');
  await ingestDocument(
    { id, title: raw.match(/^#\s+(.+)/m)![1]!, team: raw.match(/^team:\s*(\S+)/m)![1]!, content: raw.replace(/^team:.*$/m, '') },
    llm,
    store,
  );
}

const cases: Case[] = JSON.parse(await readFile('scripts/eval-cases.json', 'utf8'));
let pass = 0;
for (const c of cases) {
  const res = await answerQuestion({ question: c.question, teams: c.teams, topK: config.TOP_K, minRelevance: config.MIN_RELEVANCE }, llm, store);
  const docs = res.citations.map((x) => x.documentId);
  const ok = c.expectDocument === null ? !res.grounded : docs.includes(c.expectDocument);
  if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.question}\n      → ${res.answer.slice(0, 140)}${docs.length ? `  (cites: ${docs.join(', ')})` : ''}`);
}
console.log(`\n${pass}/${cases.length} passed`);
process.exit(pass === cases.length ? 0 : 1);
