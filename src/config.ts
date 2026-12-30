import { z } from 'zod';

/** One API key: who calls us, what they may do, which teams' documents they can read. */
export interface ApiKey {
  key: string;
  role: 'admin' | 'member';
  teams: string[]; // ["*"] means every team
}

const schema = z.object({
  LLM_PROVIDER: z.enum(['openai', 'mock']).default('mock'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  CHAT_MODEL: z.string().default('gpt-4.1-mini'),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  EMBEDDING_DIM: z.coerce.number().int().positive().default(1536),
  DATABASE_URL: z.string().optional(),
  PORT: z.coerce.number().int().default(3000),
  API_KEYS: z.string().default('dev-admin-key:admin:*'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
  DAILY_BUDGET_USD: z.coerce.number().positive().default(1),
  MIN_RELEVANCE: z.coerce.number().min(0).max(1).default(0.25),
  TOP_K: z.coerce.number().int().min(1).max(20).default(5),
  LOG_LEVEL: z.string().default('info'),
});

export type Config = z.infer<typeof schema> & { apiKeys: ApiKey[] };

export function parseApiKeys(raw: string): ApiKey[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [key, role, teams] = entry.split(':');
      if (!key || (role !== 'admin' && role !== 'member')) {
        throw new Error(`Invalid API_KEYS entry: "${entry}" (expected key:admin|member:team1|team2)`);
      }
      return { key, role, teams: (teams ?? '*').split('|').filter(Boolean) };
    });
}

/** Read .env into process.env if the file exists (Node 22+ built-in, no dotenv needed). */
export function loadDotEnv() {
  try {
    process.loadEnvFile();
  } catch {
    /* no .env file: use real environment variables */
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.parse({ ...env, DATABASE_URL: env.DATABASE_URL || undefined, OPENAI_API_KEY: env.OPENAI_API_KEY || undefined });
  if (parsed.LLM_PROVIDER === 'openai' && !parsed.OPENAI_API_KEY) {
    throw new Error('LLM_PROVIDER=openai needs OPENAI_API_KEY');
  }
  return { ...parsed, apiKeys: parseApiKeys(parsed.API_KEYS) };
}
