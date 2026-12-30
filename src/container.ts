import type { Config } from './config.js';
import { MockProvider } from './providers/mock.js';
import { OpenAiProvider } from './providers/openai.js';
import type { LlmProvider } from './providers/types.js';
import { InMemoryVectorStore } from './store/memory.js';
import { PgVectorStore } from './store/pgvector.js';
import type { VectorStore } from './store/types.js';

/** Pick the provider and store from config, so the rest of the code never checks env vars. */
export function createProvider(config: Config): LlmProvider {
  return config.LLM_PROVIDER === 'openai'
    ? new OpenAiProvider(config.OPENAI_API_KEY!, config.OPENAI_BASE_URL, config.CHAT_MODEL, config.EMBEDDING_MODEL, config.EMBEDDING_DIM)
    : new MockProvider();
}

export function createStore(config: Config): VectorStore {
  const dim = config.LLM_PROVIDER === 'openai' ? config.EMBEDDING_DIM : 256;
  return config.DATABASE_URL ? new PgVectorStore(config.DATABASE_URL, dim) : new InMemoryVectorStore();
}
