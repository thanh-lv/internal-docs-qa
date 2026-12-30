import type { ChatMessage, ChatResult, LlmProvider, ToolDefinition, Usage } from './types.js';

/**
 * Offline provider for demos, tests and CI: no API key, no cost, deterministic.
 * - embed(): feature-hashed bag of words, so texts sharing words are close in cosine space.
 * - chat(): behaves like a tool-calling model: first asks to search, then answers
 *   from the best retrieved passage with a citation.
 */
export class MockProvider implements LlmProvider {
  readonly name = 'mock';
  readonly chatModel = 'mock-chat';
  readonly embeddingModel = 'mock-embedding';

  constructor(private readonly dimensions = 256) {}

  async embed(texts: string[]): Promise<{ vectors: number[][]; usage: Usage }> {
    return {
      vectors: texts.map((t) => hashEmbed(t, this.dimensions)),
      usage: { promptTokens: texts.reduce((n, t) => n + estimateTokens(t), 0), completionTokens: 0 },
    };
  }

  async chat(messages: ChatMessage[], tools: ToolDefinition[]): Promise<ChatResult> {
    const promptTokens = messages.reduce((n, m) => n + estimateTokens('content' in m ? (m.content ?? '') : ''), 0);
    const lastTool = [...messages].reverse().find((m) => m.role === 'tool');
    const question = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';

    if (!lastTool && tools.some((t) => t.name === 'search_documents')) {
      return {
        content: null,
        toolCalls: [{ id: 'call_1', name: 'search_documents', arguments: JSON.stringify({ query: question }) }],
        usage: { promptTokens, completionTokens: 12 },
      };
    }

    let answer = "I couldn't find this in the documents you have access to.";
    try {
      const results = JSON.parse(lastTool && lastTool.role === 'tool' ? lastTool.content : '{}') as {
        results?: { citation: string; text: string }[];
      };
      const picks = (results.results ?? []).map((r) => ({ ...bestSentences(r.text, question), citation: r.citation }));
      const best = picks.sort((a, b) => b.score - a.score)[0];
      if (best) answer = `${best.text} [${best.citation}]`;
    } catch {
      /* keep the fallback answer */
    }
    return { content: answer, toolCalls: [], usage: { promptTokens, completionTokens: estimateTokens(answer) } };
  }
}

/** Pick the sentences that share the most words with the question (an extractive answer). */
function bestSentences(text: string, question: string): { text: string; score: number } {
  const q = new Set(words(question));
  const sentences = text
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20 && !s.startsWith('#') && !/sample content|fictional company/i.test(s));
  const scored = sentences.map((s, i) => ({ s, i, score: words(s).filter((w) => q.has(w)).length }));
  const top = scored.sort((a, b) => b.score - a.score || a.i - b.i)[0];
  if (!top) return { text: text.slice(0, 200), score: 0 };
  const next = sentences[top.i + 1];
  return { text: next && top.s.length < 120 ? `${top.s} ${next}` : top.s, score: top.score };
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w));
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is', 'are', 'for', 'on', 'how', 'what', 'do', 'i', 'my', 'can', 'with', 'be', 'it', 'at', 'by', 'we', 'you']);

function hashEmbed(text: string, dim: number): number[] {
  const v = new Array<number>(dim).fill(0);
  for (const w of words(text)) {
    let h = 2166136261;
    for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619);
    v[Math.abs(h) % dim]! += 1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}
