import { describe, expect, it } from 'vitest';
import { runBacktest } from '../../src/domain/backtest';
import type { Candle } from '../../src/domain/market';
import type { Strategy } from '../../src/domain/strategy';

const strategy: Strategy = {
  schemaVersion: 1,
  id: 'next-open',
  name: 'Next open',
  symbol: 'BTCUSDT',
  interval: '1h',
  positionSizePct: 100,
  entry: [{ left: { type: 'price' }, operator: 'gt', right: 11 }],
  exit: [{ left: { type: 'price' }, operator: 'gt', right: 22 }],
};

function candle(openTime: number, open: number, close: number): Candle {
  return { openTime, closeTime: openTime + 1, open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close, volume: 10 };
}

describe('deterministic backtest', () => {
  it('fills a close signal at the next candle open', () => {
    const result = runBacktest({
      strategy,
      candles: [candle(0, 10, 10), candle(1, 11, 12), candle(2, 20, 21), candle(3, 22, 23), candle(4, 30, 30)],
      initialBalance: 1000,
      feeRate: 0,
      slippageRate: 0,
    });
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toMatchObject({ entryTime: 2, entryPrice: 20, exitTime: 4, exitPrice: 30 });
  });

  it('never spends more quote balance than available', () => {
    const result = runBacktest({
      strategy,
      candles: [candle(0, 10, 10), candle(1, 11, 12), candle(2, 100, 120)],
      initialBalance: 100,
      feeRate: 0.02,
      slippageRate: 0.05,
    });
    expect(result.trades).toHaveLength(0);
    expect(result.openPosition?.entryCost).toBeLessThanOrEqual(100);
    expect(result.quoteBalance).toBeGreaterThanOrEqual(0);
    expect(result.finalEquity).toBeGreaterThan(0);
  });

  it('subtracts fees and adverse slippage from simulated equity', () => {
    const candles = [candle(0, 100, 100), candle(1, 100, 110), candle(2, 100, 120), candle(3, 100, 100), candle(4, 100, 100)];
    const noCosts = runBacktest({ strategy: { ...strategy, positionSizePct: 50, entry: [{ left: { type: 'price' }, operator: 'gt', right: 105 }], exit: [{ left: { type: 'price' }, operator: 'lt', right: 105 }] }, candles, initialBalance: 1000, feeRate: 0, slippageRate: 0 });
    const costs = runBacktest({ strategy: { ...strategy, positionSizePct: 50, entry: [{ left: { type: 'price' }, operator: 'gt', right: 105 }], exit: [{ left: { type: 'price' }, operator: 'lt', right: 105 }] }, candles, initialBalance: 1000, feeRate: 0.01, slippageRate: 0.02 });
    expect(costs.totalCosts).toBeGreaterThan(0);
    expect(costs.finalEquity).toBeLessThan(noCosts.finalEquity);
    expect(costs.trades[0].fees).toBeGreaterThan(0);
    expect(costs.trades[0].slippageCost).toBeGreaterThan(0);
  });

  it('rejects invalid balances and malformed candle sequences', () => {
    expect(() => runBacktest({ strategy, candles: [candle(0, 10, 10)], initialBalance: 0 })).toThrow();
    expect(() => runBacktest({ strategy, candles: [candle(1, 10, 10), candle(1, 10, 10)], initialBalance: 100 })).toThrow();
  });
});
