import { describe, expect, it } from 'vitest';
import { chunkText } from '../src/chunker.js';
import { parseApiKeys } from '../src/config.js';
import { slug } from '../src/ingest.js';
import { redact } from '../src/privacy.js';
import { RateLimiter } from '../src/rateLimit.js';
import { cosine } from '../src/store/memory.js';
import { costUsd, UsageTracker } from '../src/usage.js';

describe('chunkText', () => {
  it('keeps short text as one chunk', () => {
    expect(chunkText('Hello world.')).toEqual(['Hello world.']);
  });

  it('splits long text with overlap and no chunk over the limit', () => {
    const para = 'Sentence number one is here. '.repeat(30);
    const chunks = chunkText(`${para}\n\n${para}\n\n${para}`, { maxChars: 400, overlap: 80 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(400 + 80 + 2);
  });

  it('returns nothing for empty input', () => {
    expect(chunkText('   \n\n ')).toEqual([]);
  });
});

describe('config', () => {
  it('parses API keys with roles and teams', () => {
    expect(parseApiKeys('a:admin:*,b:member:hr|general')).toEqual([
      { key: 'a', role: 'admin', teams: ['*'] },
      { key: 'b', role: 'member', teams: ['hr', 'general'] },
    ]);
  });

  it('rejects an invalid role', () => {
    expect(() => parseApiKeys('a:owner:hr')).toThrow();
  });
});

describe('privacy', () => {
  it('masks emails and phone numbers in logs', () => {
    const out = redact('Contact lan.nguyen@acme.vn or +84 964 337 489 about leave');
    expect(out).not.toContain('acme.vn');
    expect(out).not.toContain('964');
    expect(out).toContain('[email]');
  });
});

describe('rate limiter', () => {
  it('allows N requests per minute, then asks to wait, then refills', () => {
    let t = 0;
    const rl = new RateLimiter(3, () => t);
    expect([rl.take('k'), rl.take('k'), rl.take('k')]).toEqual([0, 0, 0]);
    expect(rl.take('k')).toBeGreaterThan(0);
    t += 20_000; // a third of a minute refills one token
    expect(rl.take('k')).toBe(0);
    expect(rl.take('other')).toBe(0); // buckets are per key
  });
});

describe('usage and cost', () => {
  it('prices tokens per model', () => {
    expect(costUsd('gpt-4.1-mini', { promptTokens: 1_000_000, completionTokens: 0 })).toBeCloseTo(0.4);
    expect(costUsd('unknown-model', { promptTokens: 999, completionTokens: 999 })).toBe(0);
  });

  it('blocks a key once its daily budget is spent and resets the next day', () => {
    let now = new Date('2026-12-30T10:00:00Z');
    const u = new UsageTracker(0.5, () => now);
    u.record('k', 'gpt-4.1-mini', { promptTokens: 1_250_000, completionTokens: 0 }); // $0.50
    expect(u.isOverBudget('k')).toBe(true);
    expect(u.isOverBudget('other')).toBe(false);
    now = new Date('2026-12-31T00:00:01Z');
    expect(u.isOverBudget('k')).toBe(false);
  });

  it('reports latency percentiles', () => {
    const u = new UsageTracker(1);
    for (let i = 1; i <= 100; i++) u.observe(i, true);
    const s = u.snapshot();
    expect(s.latencyMs.p50).toBeGreaterThanOrEqual(50);
    expect(s.latencyMs.p95).toBeGreaterThanOrEqual(95);
  });
});

describe('helpers', () => {
  it('cosine similarity', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
  });

  it('slugifies titles, including Vietnamese', () => {
    expect(slug('Chính sách nghỉ phép 2026')).toBe('chinh-sach-nghi-phep-2026');
  });
});
