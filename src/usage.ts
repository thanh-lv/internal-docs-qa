import type { Usage } from './providers/types.js';

/** USD per 1M tokens. Update when vendor prices change; unknown models count as 0. */
const PRICES: Record<string, { input: number; output: number }> = {
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1-nano': { input: 0.1, output: 0.4 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'text-embedding-3-small': { input: 0.02, output: 0 },
  'text-embedding-3-large': { input: 0.13, output: 0 },
};

export function costUsd(model: string, usage: Usage): number {
  const p = PRICES[model];
  if (!p) return 0;
  return (usage.promptTokens * p.input + usage.completionTokens * p.output) / 1_000_000;
}

/**
 * Tracks spend per API key per day and the latency of every request,
 * so we can refuse calls over budget and expose p50/p95 on /metrics.
 */
export class UsageTracker {
  private spend = new Map<string, number>(); // `${day}:${key}` -> USD
  private latencies: number[] = [];
  private totals = { requests: 0, errors: 0, refusedOverBudget: 0, rateLimited: 0, promptTokens: 0, completionTokens: 0, costUsd: 0 };

  constructor(private readonly dailyBudgetUsd: number, private readonly now = () => new Date()) {}

  private day() {
    return this.now().toISOString().slice(0, 10);
  }

  spentToday(key: string) {
    return this.spend.get(`${this.day()}:${key}`) ?? 0;
  }

  isOverBudget(key: string) {
    return this.spentToday(key) >= this.dailyBudgetUsd;
  }

  record(key: string, model: string, usage: Usage) {
    const cost = costUsd(model, usage);
    const k = `${this.day()}:${key}`;
    this.spend.set(k, (this.spend.get(k) ?? 0) + cost);
    this.totals.promptTokens += usage.promptTokens;
    this.totals.completionTokens += usage.completionTokens;
    this.totals.costUsd += cost;
    return cost;
  }

  observe(ms: number, ok: boolean) {
    this.totals.requests++;
    if (!ok) this.totals.errors++;
    this.latencies.push(ms);
    if (this.latencies.length > 1000) this.latencies.shift(); // rolling window
  }

  count(kind: 'refusedOverBudget' | 'rateLimited') {
    this.totals[kind]++;
  }

  snapshot() {
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const pct = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]! : 0);
    return {
      ...this.totals,
      costUsd: Number(this.totals.costUsd.toFixed(6)),
      latencyMs: { p50: Math.round(pct(50)), p95: Math.round(pct(95)), samples: sorted.length },
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    };
  }
}
