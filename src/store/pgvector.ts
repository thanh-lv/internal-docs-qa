import pg from 'pg';
import pgvector from 'pgvector/pg';
import type { Chunk, DocumentInfo, SearchHit, VectorStore } from './types.js';

/** Postgres + pgvector: HNSW index on cosine distance, team filter in SQL. */
export class PgVectorStore implements VectorStore {
  private pool: pg.Pool;

  constructor(connectionString: string, private readonly dimensions: number) {
    this.pool = new pg.Pool({ connectionString, max: 10 });
    this.pool.on('connect', (client) => pgvector.registerTypes(client));
  }

  async init() {
    await this.pool.query('CREATE EXTENSION IF NOT EXISTS vector');
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        team TEXT NOT NULL,
        chunks INT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS chunks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        idx INT NOT NULL,
        team TEXT NOT NULL,
        text TEXT NOT NULL,
        embedding vector(${this.dimensions}) NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops);
      CREATE INDEX IF NOT EXISTS chunks_team ON chunks (team);
    `);
  }

  async upsertDocument(doc: Omit<DocumentInfo, 'chunks' | 'createdAt'>, chunks: Chunk[]) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM documents WHERE id = $1', [doc.id]); // re-ingest replaces old chunks
      await client.query('INSERT INTO documents (id, title, team, chunks) VALUES ($1, $2, $3, $4)', [doc.id, doc.title, doc.team, chunks.length]);
      for (const c of chunks) {
        await client.query('INSERT INTO chunks (id, document_id, idx, team, text, embedding) VALUES ($1, $2, $3, $4, $5, $6)', [
          c.id, c.documentId, c.index, c.team, c.text, pgvector.toSql(c.embedding),
        ]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async search(embedding: number[], { topK, teams }: { topK: number; teams: string[] }): Promise<SearchHit[]> {
    const all = teams.includes('*');
    const { rows } = await this.pool.query(
      `SELECT c.id, c.document_id, d.title, c.team, c.idx, c.text, 1 - (c.embedding <=> $1) AS score
         FROM chunks c JOIN documents d ON d.id = c.document_id
        WHERE ($2::boolean OR c.team = ANY($3))
        ORDER BY c.embedding <=> $1
        LIMIT $4`,
      [pgvector.toSql(embedding), all, teams, topK],
    );
    return rows.map((r) => ({
      chunk: { id: r.id, documentId: r.document_id, documentTitle: r.title, team: r.team, index: r.idx, text: r.text },
      score: Number(r.score),
    }));
  }

  async getDocument(id: string, teams: string[]) {
    const all = teams.includes('*');
    const { rows } = await this.pool.query('SELECT * FROM documents WHERE id = $1 AND ($2::boolean OR team = ANY($3))', [id, all, teams]);
    const d = rows[0];
    if (!d) return null;
    const parts = await this.pool.query('SELECT text FROM chunks WHERE document_id = $1 ORDER BY idx', [id]);
    return {
      info: { id: d.id, title: d.title, team: d.team, chunks: d.chunks, createdAt: new Date(d.created_at).toISOString() },
      text: parts.rows.map((r) => r.text).join('\n\n'),
    };
  }

  async listDocuments(teams: string[]) {
    const all = teams.includes('*');
    const { rows } = await this.pool.query('SELECT * FROM documents WHERE $1::boolean OR team = ANY($2) ORDER BY created_at DESC', [all, teams]);
    return rows.map((d) => ({ id: d.id, title: d.title, team: d.team, chunks: d.chunks, createdAt: new Date(d.created_at).toISOString() }));
  }

  async deleteDocument(id: string) {
    const res = await this.pool.query('DELETE FROM documents WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async close() {
    await this.pool.end();
  }
}
