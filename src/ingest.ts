import { createHash } from 'node:crypto';
import { chunkText } from './chunker.js';
import type { LlmProvider, Usage } from './providers/types.js';
import type { Chunk, VectorStore } from './store/types.js';

export interface IngestInput {
  title: string;
  team: string;
  content: string;
  id?: string;
}

const BATCH = 64; // embeddings per API call

/** Chunk → embed in batches → store. Re-ingesting the same id replaces the old version. */
export async function ingestDocument(input: IngestInput, llm: LlmProvider, store: VectorStore) {
  const id = input.id ?? slug(input.title);
  const texts = chunkText(input.content);
  if (!texts.length) throw new Error('Document is empty');

  const usage: Usage = { promptTokens: 0, completionTokens: 0 };
  const chunks: Chunk[] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH);
    // Prefix the title so a chunk keeps its context (e.g. "Leave policy: ...").
    const res = await llm.embed(batch.map((t) => `${input.title}\n${t}`));
    usage.promptTokens += res.usage.promptTokens;
    res.vectors.forEach((embedding, j) => {
      const index = i + j;
      chunks.push({ id: `${id}#${index}`, documentId: id, documentTitle: input.title, team: input.team, index, text: batch[j]!, embedding });
    });
  }
  await store.upsertDocument({ id, title: input.title, team: input.team }, chunks);
  return { id, chunks: chunks.length, usage };
}

export function slug(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return base || createHash('sha1').update(title).digest('hex').slice(0, 12);
}
