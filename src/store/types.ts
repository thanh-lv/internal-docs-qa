export interface Chunk {
  id: string; // `${documentId}#${index}`
  documentId: string;
  documentTitle: string;
  team: string;
  index: number;
  text: string;
  embedding: number[];
}

export interface SearchHit {
  chunk: Omit<Chunk, 'embedding'>;
  score: number; // cosine similarity, 1 = identical
}

export interface DocumentInfo {
  id: string;
  title: string;
  team: string;
  chunks: number;
  createdAt: string;
}

/** Storage for document chunks and their embeddings. Every search is filtered by team. */
export interface VectorStore {
  init(): Promise<void>;
  upsertDocument(doc: Omit<DocumentInfo, 'chunks' | 'createdAt'>, chunks: Chunk[]): Promise<void>;
  search(embedding: number[], opts: { topK: number; teams: string[] }): Promise<SearchHit[]>;
  getDocument(id: string, teams: string[]): Promise<{ info: DocumentInfo; text: string } | null>;
  listDocuments(teams: string[]): Promise<DocumentInfo[]>;
  deleteDocument(id: string): Promise<boolean>;
  close(): Promise<void>;
}

export const canSeeTeam = (teams: string[], team: string) => teams.includes('*') || teams.includes(team);
