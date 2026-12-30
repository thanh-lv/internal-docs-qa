import { canSeeTeam, type Chunk, type DocumentInfo, type SearchHit, type VectorStore } from './types.js';

/** Brute-force cosine search in memory. Good for demos, tests and small document sets. */
export class InMemoryVectorStore implements VectorStore {
  private docs = new Map<string, DocumentInfo>();
  private chunks = new Map<string, Chunk[]>();

  async init() {}
  async close() {}

  async upsertDocument(doc: Omit<DocumentInfo, 'chunks' | 'createdAt'>, chunks: Chunk[]) {
    this.docs.set(doc.id, { ...doc, chunks: chunks.length, createdAt: new Date().toISOString() });
    this.chunks.set(doc.id, chunks);
  }

  async search(embedding: number[], { topK, teams }: { topK: number; teams: string[] }): Promise<SearchHit[]> {
    const hits: SearchHit[] = [];
    for (const [docId, list] of this.chunks) {
      const doc = this.docs.get(docId);
      if (!doc || !canSeeTeam(teams, doc.team)) continue; // access control happens before ranking
      for (const { embedding: e, ...chunk } of list) hits.push({ chunk, score: cosine(embedding, e) });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  async getDocument(id: string, teams: string[]) {
    const info = this.docs.get(id);
    if (!info || !canSeeTeam(teams, info.team)) return null;
    return { info, text: (this.chunks.get(id) ?? []).map((c) => c.text).join('\n\n') };
  }

  async listDocuments(teams: string[]) {
    return [...this.docs.values()].filter((d) => canSeeTeam(teams, d.team));
  }

  async deleteDocument(id: string) {
    this.chunks.delete(id);
    return this.docs.delete(id);
  }
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0;
    dot += x * y; na += x * x; nb += y * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
