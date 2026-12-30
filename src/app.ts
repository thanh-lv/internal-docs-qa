import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import type { ApiKey, Config } from './config.js';
import { ingestDocument } from './ingest.js';
import { redact } from './privacy.js';
import type { LlmProvider } from './providers/types.js';
import { answerQuestion } from './qa.js';
import { RateLimiter } from './rateLimit.js';
import { canSeeTeam, type VectorStore } from './store/types.js';
import { UsageTracker } from './usage.js';

declare module 'fastify' {
  interface FastifyRequest {
    caller?: ApiKey;
  }
}

const AskBody = z.object({ question: z.string().trim().min(3).max(1000) });
const DocBody = z.object({
  title: z.string().trim().min(1).max(200),
  team: z.string().trim().regex(/^[a-z0-9-]{1,40}$/, 'team must be lowercase letters, digits or dashes'),
  content: z.string().min(1).max(500_000),
  id: z.string().regex(/^[a-z0-9-]{1,80}$/).optional(),
});

export interface Deps {
  config: Config;
  llm: LlmProvider;
  store: VectorStore;
  usage?: UsageTracker;
  limiter?: RateLimiter;
}

export function buildApp({ config, llm, store, usage = new UsageTracker(config.DAILY_BUDGET_USD), limiter = new RateLimiter(config.RATE_LIMIT_PER_MINUTE) }: Deps) {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers["x-api-key"]', 'req.headers.authorization'],
    },
    bodyLimit: 2 * 1024 * 1024,
  });

  const keys = new Map(config.apiKeys.map((k) => [k.key, k]));

  // --- auth: every /api and /metrics call needs a valid API key -------------
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api') && !req.url.startsWith('/metrics')) return;
    const header = req.headers['x-api-key'] ?? req.headers.authorization?.replace(/^Bearer\s+/i, '');
    const caller = typeof header === 'string' ? keys.get(header) : undefined;
    if (!caller) return reply.code(401).send({ error: 'Missing or invalid API key' });
    req.caller = caller;
  });

  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.caller?.role !== 'admin') return reply.code(403).send({ error: 'Admin role required' });
  };

  // Rate limit + daily budget for the endpoints that cost money.
  const guardSpend = async (req: FastifyRequest, reply: FastifyReply) => {
    const key = req.caller!.key;
    const wait = limiter.take(key);
    if (wait > 0) {
      usage.count('rateLimited');
      return reply.code(429).header('Retry-After', String(wait)).send({ error: `Too many requests, retry in ${wait}s` });
    }
    if (usage.isOverBudget(key)) {
      usage.count('refusedOverBudget');
      return reply.code(429).send({ error: 'Daily AI budget for this key is used up' });
    }
  };

  app.addHook('onResponse', async (req, reply) => {
    if (req.url.startsWith('/api')) usage.observe(reply.elapsedTime, reply.statusCode < 500);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof z.ZodError) {
      return reply.code(422).send({ error: 'Invalid request', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    const e = err as Error & { statusCode?: number };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
    const isTimeout = e.name === 'TimeoutError' || e.name === 'AbortError';
    req.log.error({ err }, 'request failed');
    return reply.code(isTimeout ? 504 : 502).send({ error: isTimeout ? 'The AI provider timed out' : 'Upstream AI provider error' });
  });

  // --- routes ----------------------------------------------------------------
  app.get('/health', async () => ({ status: 'ok', provider: llm.name, chatModel: llm.chatModel }));

  app.get('/metrics', { preHandler: requireAdmin }, async () => usage.snapshot());

  app.post('/api/ask', { preHandler: guardSpend }, async (req) => {
    const { question } = AskBody.parse(req.body);
    const caller = req.caller!;
    const started = performance.now();
    const result = await answerQuestion(
      { question, teams: caller.teams, topK: config.TOP_K, minRelevance: config.MIN_RELEVANCE },
      llm,
      store,
    );
    const cost = usage.record(caller.key, llm.chatModel, result.usage.chat) + usage.record(caller.key, llm.embeddingModel, result.usage.embedding);
    req.log.info(
      {
        question: redact(question),
        grounded: result.grounded,
        citations: result.citations.map((c) => c.citation),
        toolCalls: result.toolCalls.length,
        tokens: result.usage,
        costUsd: Number(cost.toFixed(6)),
        ms: Math.round(performance.now() - started),
      },
      'answered',
    );
    return { ...result, costUsd: Number(cost.toFixed(6)) };
  });

  app.get('/api/documents', async (req) => ({ documents: await store.listDocuments(req.caller!.teams) }));

  app.get<{ Params: { id: string } }>('/api/documents/:id', async (req, reply) => {
    const doc = await store.getDocument(req.params.id, req.caller!.teams);
    if (!doc) return reply.code(404).send({ error: 'Document not found' }); // 404, not 403: don't reveal other teams' docs
    return doc;
  });

  app.post('/api/documents', { preHandler: [requireAdmin, guardSpend] }, async (req, reply) => {
    const body = DocBody.parse(req.body);
    if (!canSeeTeam(req.caller!.teams, body.team)) return reply.code(403).send({ error: 'You cannot add documents for this team' });
    const res = await ingestDocument(body, llm, store);
    usage.record(req.caller!.key, llm.embeddingModel, res.usage);
    req.log.info({ documentId: res.id, chunks: res.chunks, tokens: res.usage.promptTokens }, 'ingested');
    return reply.code(201).send({ id: res.id, chunks: res.chunks });
  });

  app.delete<{ Params: { id: string } }>('/api/documents/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const ok = await store.deleteDocument(req.params.id);
    return ok ? reply.code(204).send() : reply.code(404).send({ error: 'Document not found' });
  });

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', ...(import.meta.url.includes('/dist/') ? ['..'] : []));
  app.register(fastifyStatic, { root: path.join(root, 'public') });

  return app;
}
