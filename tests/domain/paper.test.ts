import { describe, expect, it } from 'vitest';
import { advancePaperAccount, createPaperAccount, validatePaperAccount } from '../../src/domain/paper';
import type { Candle } from '../../src/domain/market';
import type { BacktestTrade } from '../../src/domain/backtest';
import type { PaperAccount } from '../../src/domain/paper';
import type { Strategy } from '../../src/domain/strategy';
import { MAX_STATE_BYTES, defaultAppState, validateAppState } from '../../server/store.mjs';

const minute = 60_000;
const strategy: Strategy = {
  schemaVersion: 1,
  id: 'paper-test',
  name: 'Paper test',
  symbol: 'BTCUSDT',
  interval: '1m',
  positionSizePct: 50,
  entry: [{ left: { type: 'price' }, operator: 'gt', right: 11 }],
  exit: [{ left: { type: 'price' }, operator: 'gt', right: 22 }],
};

function candle(index: number, open: number, close: number): Candle {
  return { openTime: index * minute, closeTime: (index + 1) * minute - 1, open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close, volume: 1 };
}

function account(id: string, initialBalance = 1000) {
  return createPaperAccount({ id, name: id, strategy, initialBalance, seedCandles: [candle(0, 10, 10), candle(1, 10, 10)] });
}

describe('isolated paper accounts', () => {
  it('keeps strategy balances isolated', () => {
    const first = advancePaperAccount(account('first', 1000), [candle(2, 10, 12), candle(3, 20, 21)]);
    const second = advancePaperAccount(account('second', 2000), [candle(2, 10, 12), candle(3, 20, 21)]);
    expect(first.position?.quantity).toBeGreaterThan(0);
    expect(second.position?.quantity).toBeGreaterThan(first.position!.quantity);
    expect(first.quoteBalance).not.toBe(second.quoteBalance);
  });

  it('replays multiple missed closed candles from the saved checkpoint', () => {
    const next = advancePaperAccount(account('replay'), [
      candle(2, 10, 12), candle(3, 20, 21), candle(4, 22, 23), candle(5, 30, 30),
    ]);
    expect(next.ledger).toHaveLength(1);
    expect(next.ledger[0].entryTime).toBe(candle(3, 20, 21).openTime);
    expect(next.ledger[0].exitTime).toBe(candle(5, 30, 30).openTime);
    expect(next.lastProcessedCloseTime).toBe(candle(5, 30, 30).closeTime);
  });

  it('does not duplicate a processed candle or checkpoint fill', () => {
    const seeded = account('idempotent');
    const signaled = advancePaperAccount(seeded, [candle(2, 10, 12)]);
    const repeatedSignal = advancePaperAccount(signaled, [candle(2, 10, 12)]);
    const filled = advancePaperAccount(repeatedSignal, [candle(3, 20, 21)]);
    const repeatedFill = advancePaperAccount(filled, [candle(3, 20, 21)]);
    expect(repeatedSignal).toEqual(signaled);
    expect(repeatedFill).toEqual(filled);
    expect(filled.ledger).toHaveLength(0);
    expect(filled.position?.entryTime).toBe(candle(3, 20, 21).openTime);
  });

  it('pauses when candle history has a gap', () => {
    const seeded = account('gap');
    const paused = advancePaperAccount(seeded, [candle(3, 12, 13)]);
    expect(paused.status).toBe('paused');
    expect(paused.pauseReason).toMatch(/gap|пропущен|нет свечей/i);
    expect(paused.lastProcessedCloseTime).toBe(seeded.lastProcessedCloseTime);
    expect(paused.quoteBalance).toBe(seeded.quoteBalance);
  });

  it('keeps paper state persistable after many closed trades', () => {
    const closes = [10, 10, 12, 21, 23, 30];
    const candles = Array.from({ length: 602 }, (_, index) => {
      const close = index < 2 ? closes[index] : closes[2 + ((index - 2) % 4)];
      return candle(index, close, close);
    });
    const advanced = advancePaperAccount(account('bounded'), candles.slice(2));

    expect(advanced.closedTradeCount).toBeGreaterThan(50);
    expect(advanced.winCount).toBe(advanced.closedTradeCount);
    expect(advanced.ledger).toHaveLength(50);
    expect(advanced.ledger.every((trade) => trade.netPnl > 0)).toBe(true);

    const state = {
      ...defaultAppState(),
      strategies: [strategy],
      paperAccounts: [advanced, { ...advanced, id: 'bounded-copy', name: 'bounded-copy' }],
    };
    expect(Buffer.byteLength(JSON.stringify(state))).toBeLessThan(MAX_STATE_BYTES);
    expect(() => validateAppState(state)).not.toThrow();
  });

  it('compacts existing ledgers and derives lifetime counters', () => {
    const ledger: BacktestTrade[] = Array.from({ length: 60 }, (_, index) => ({
      entryTime: index * 2 * minute,
      exitTime: index * 2 * minute + minute / 2,
      entryPrice: 10,
      exitPrice: 11,
      quantity: 1,
      entryCost: 10,
      exitProceeds: 11,
      fees: 0,
      slippageCost: 0,
      netPnl: 1,
      returnPct: 10,
    }));
    const legacy = { ...account('legacy'), ledger } as unknown as PaperAccount;
    delete (legacy as Partial<PaperAccount>).closedTradeCount;
    delete (legacy as Partial<PaperAccount>).winCount;

    const normalized = validatePaperAccount(legacy);

    expect(normalized.closedTradeCount).toBe(60);
    expect(normalized.winCount).toBe(60);
    expect(normalized.ledger).toHaveLength(50);
    expect(normalized.ledger[0].entryTime).toBe(20 * minute);
  });
});
