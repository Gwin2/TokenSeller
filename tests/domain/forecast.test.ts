import { describe, expect, it } from 'vitest';
import { analyzeHistory, buildTargetProposal } from '../../src/domain/forecast';
import type { NewsDigest } from '../../src/domain/forecast';
import type { PortfolioRow } from '../../src/domain/portfolio';

const now = Date.UTC(2026, 11, 17);
const points = (daily: number) => Array.from({ length: 90 }, (_, index) => ({
  date: new Date(now - (89 - index) * 24 * 60 * 60_000).toISOString().slice(0, 10),
  close: 100 * (1 + daily) ** index,
}));
const news: NewsDigest = {
  symbol: 'AAA', fetchedAt: new Date(now).toISOString(), articles: [], macro: [],
  coverage: { company: true, macro: true },
};
const row = (id: string, value: number): PortfolioRow => ({
  id, name: id, type: 'stock', symbol: id, currency: 'RUB', quantity: 1, averageEntry: value,
  price: value, value, pnl: 0, baseValue: value, basePnl: 0, priceStatus: 'market', source: 'MOEX', asOf: '',
});

describe('portfolio forecast', () => {
  it('produces a wider scenario range for a longer horizon', () => {
    const short = analyzeHistory(points(0.002), 'stock', 1, news, now)!;
    const long = analyzeHistory(points(0.002), 'stock', 4, news, now)!;
    expect(short.expectedChange).toBeGreaterThan(0);
    expect(long.expectedChange).toBeGreaterThan(short.expectedChange);
    expect(long.upperChange - long.lowerChange).toBeGreaterThan(short.upperChange - short.lowerChange);
    expect(long.eligibleForProposal).toBe(true);
  });

  it('blocks allocation suggestions for event risk or missing coverage', () => {
    const risky = analyzeHistory(points(0.002), 'stock', 4, {
      ...news, articles: [{ title: 'Issuer faces bankruptcy', url: 'https://news.google.com/x', source: 'News', publishedAt: new Date(now).toISOString() }],
    }, now)!;
    expect(risky.eventRisk).toBe(true);
    expect(risky.eligibleForProposal).toBe(false);
    expect(analyzeHistory(points(0.002), 'stock', 4, undefined, now)?.eligibleForProposal).toBe(false);
    expect(analyzeHistory(points(0.002).slice(-20), 'stock', 4, news, now)).toBeUndefined();
  });

  it('caps a proposed shift at two percentage points and preserves total', () => {
    const positive = analyzeHistory(points(0.003), 'stock', 4, news, now)!;
    const negative = analyzeHistory(points(-0.003), 'stock', 4, news, now)!;
    const proposal = buildTargetProposal([row('AAA', 600), row('BBB', 400)], new Map([
      ['AAA', positive], ['BBB', negative],
    ]))!;
    expect(proposal.shiftPct).toBeGreaterThan(0);
    expect(proposal.shiftPct).toBeLessThanOrEqual(2);
    expect(proposal.rows.reduce((sum, item) => sum + item.targetPct, 0)).toBeCloseTo(100);
    expect(proposal.rows.find((item) => item.id === 'AAA')?.targetPct).toBeGreaterThan(60);
  });
});
