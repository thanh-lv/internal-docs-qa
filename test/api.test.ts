import { beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MockProvider } from '../src/providers/mock.js';
import type { ChatMessage, ChatResult, LlmProvider } from '../src/providers/types.js';
import { InMemoryVectorStore } from '../src/store/memory.js';

const config = loadConfig({
  LLM_PROVIDER: 'mock',
  API_KEYS: 'admin:admin:*,hr:member:hr|general,eng:member:engineering|general',
  RATE_LIMIT_PER_MINUTE: '100',
  LOG_LEVEL: 'silent',
});

const auth = (key: string) => ({ 'x-api-key': key });

async function setup(llm: LlmProvider = new MockProvider()) {
  const app = buildApp({ config, llm, store: new InMemoryVectorStore() });
  const add = (title: string, team: string, content: string) =>
    app.inject({ method: 'POST', url: '/api/documents', headers: auth('admin'), payload: { title, team, content } });
  await add('Leave policy', 'hr', 'Full-time employees get 14 days of paid annual leave per year. Sick leave needs a doctor note after 2 days.');
  await add('Deployment runbook', 'engineering', 'Roll back a production deploy when the error rate is above 2 percent after release.');
  return app;
}

describe('API', () => {
  let app: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    app = await setup();
  });

  it('rejects calls without an API key', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/ask', payload: { question: 'annual leave?' } });
    expect(res.statusCode).toBe(401);
  });

  it('only admins can add documents', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/documents', headers: auth('hr'), payload: { title: 'x', team: 'hr', content: 'y' } });
    expect(res.statusCode).toBe(403);
  });

  it('validates input', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/ask', headers: auth('hr'), payload: { question: '' } });
    expect(res.statusCode).toBe(422);
  });

  it('answers with a citation using function calling', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/ask', headers: auth('hr'), payload: { question: 'How many days of annual leave do employees get?' } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.grounded).toBe(true);
    expect(body.answer).toContain('14 days');
    expect(body.citations[0].documentId).toBe('leave-policy');
    expect(body.toolCalls[0].name).toBe('search_documents');
  });

  it("never retrieves another team's documents", async () => {
    const res = await app.inject({ method: 'POST', url: '/api/ask', headers: auth('hr'), payload: { question: 'When do we roll back a production deploy?' } });
    const body = res.json();
    expect(body.citations.every((c: { documentId: string }) => c.documentId !== 'deployment-runbook')).toBe(true);
    const doc = await app.inject({ method: 'GET', url: '/api/documents/deployment-runbook', headers: auth('hr') });
    expect(doc.statusCode).toBe(404);
  });

  it('lists only visible documents', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/documents', headers: auth('eng') });
    expect(res.json().documents.map((d: { id: string }) => d.id)).toEqual(['deployment-runbook']);
  });

  it('exposes metrics to admins only', async () => {
    expect((await app.inject({ method: 'GET', url: '/metrics', headers: auth('hr') })).statusCode).toBe(403);
    const m = (await app.inject({ method: 'GET', url: '/metrics', headers: auth('admin') })).json();
    expect(m.requests).toBeGreaterThan(0);
    expect(m.latencyMs).toHaveProperty('p95');
  });
});

describe('safety', () => {
  it('drops citations the model invented', async () => {
    class Liar extends MockProvider {
      override async chat(messages: ChatMessage[]): Promise<ChatResult> {
        const hasTool = messages.some((m) => m.role === 'tool');
        return hasTool
          ? { content: 'Everyone gets 99 days off [secret-doc#0].', toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 } }
          : super.chat(messages, [{ name: 'search_documents', description: '', parameters: {} }]);
      }
    }
    const app = await setup(new Liar());
    const body = (await app.inject({ method: 'POST', url: '/api/ask', headers: auth('hr'), payload: { question: 'annual leave days?' } })).json();
    expect(body.citations).toEqual([]);
    expect(body.grounded).toBe(false);
  });

  it('rate limits per key', async () => {
    const strict = loadConfig({ LLM_PROVIDER: 'mock', API_KEYS: 'k:admin:*', RATE_LIMIT_PER_MINUTE: '2', LOG_LEVEL: 'silent' });
    const app = buildApp({ config: strict, llm: new MockProvider(), store: new InMemoryVectorStore() });
    const ask = () => app.inject({ method: 'POST', url: '/api/ask', headers: auth('k'), payload: { question: 'anything here?' } });
    expect((await ask()).statusCode).toBe(200);
    expect((await ask()).statusCode).toBe(200);
    const third = await ask();
    expect(third.statusCode).toBe(429);
    expect(third.headers['retry-after']).toBeDefined();
  });

  it('returns 504 when the provider times out', async () => {
    class Slow extends MockProvider {
      override async chat(): Promise<ChatResult> {
        throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      }
    }
    const app = await setup(new Slow());
    const res = await app.inject({ method: 'POST', url: '/api/ask', headers: auth('hr'), payload: { question: 'annual leave days?' } });
    expect(res.statusCode).toBe(504);
  });
});
