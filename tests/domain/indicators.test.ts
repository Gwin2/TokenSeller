import { describe, expect, it } from 'vitest';

let indicators: typeof import('../../src/domain/indicators') | undefined;
try {
  indicators = await import('../../src/domain/indicators');
} catch {
  // The missing implementation is asserted below during RED.
}

function api() {
  expect(typeof indicators?.sma).toBe('function');
  return indicators!;
}

describe('market indicators', () => {
  it('aligns SMA and EMA with a period-SMA seed', () => {
    expect(api().sma([1, 2, 3, 4], 3)).toEqual([null, null, 2, 3]);
    expect(api().ema([1, 2, 3, 4], 3)).toEqual([null, null, 2, 3]);
  });

  it('calculates Wilder RSI and treats a flat range as neutral', () => {
    expect(api().rsi([1, 2, 3, 2, 2, 3], 2)).toEqual([null, null, 100, 50, 50, 83.33333333333333]);
    expect(api().rsi([10, 10, 10], 2)).toEqual([null, null, 50]);
  });

  it('returns aligned MACD and population-deviation Bollinger bands', () => {
    const result = api().macd([1, 2, 3, 4], 2, 3, 2);
    expect(result.macd).toEqual([null, null, 0.5, 0.5]);
    expect(result.signal).toEqual([null, null, null, 0.5]);
    expect(result.histogram).toEqual([null, null, null, 0]);
    expect(api().bollinger([1, 2, 3], 2, 2)).toEqual({
      lower: [null, 0.5, 1.5],
      middle: [null, 1.5, 2.5],
      upper: [null, 2.5, 3.5],
    });
  });

  it('rejects invalid periods and non-finite prices', () => {
    expect(() => api().sma([1, 2], 0)).toThrow(RangeError);
    expect(() => api().ema([1, Number.NaN], 1)).toThrow(/finite/i);
    expect(() => api().bollinger([1, 2], 2, -1)).toThrow(RangeError);
  });
});
