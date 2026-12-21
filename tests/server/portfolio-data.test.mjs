import { describe, expect, it } from 'vitest';
import { createPortfolioData, parseMoexQuote } from '../../server/portfolio-data.mjs';

const moexColumns = ['SECID', 'BOARDID', 'LAST', 'LCURRENTPRICE', 'MARKETPRICE', 'SYSTIME'];

describe('portfolio market data', () => {
  it('selects the main MOEX board for a share', () => {
    const data = {
      marketdata: { columns: moexColumns, data: [
        ['SBER', 'SPEQ', null, null, 277.67, '2026-12-17 11:00:00'],
        ['SBER', 'TQBR', 275.11, 275.06, 277.67, '2026-12-17 15:13:09'],
      ] },
      securities: { columns: ['SECID', 'BOARDID'], data: [['SBER', 'TQBR']] },
    };
    expect(parseMoexQuote(data, 'SBER', 'stock')).toMatchObject({ price: 275.11, currency: 'RUB', delayed: true });
  });

  it('converts a bond quote from percent of face value and adds accrued interest', () => {
    const data = {
      marketdata: { columns: moexColumns, data: [['SU26238RMFS4', 'TQOB', 49.627, null, null, '2026-12-17 15:13:09']] },
      securities: { columns: ['SECID', 'BOARDID', 'FACEVALUE', 'FACEUNIT', 'ACCRUEDINT'],
        data: [['SU26238RMFS4', 'TQOB', 1000, 'SUR', 12.5]] },
    };
    expect(parseMoexQuote(data, 'SU26238RMFS4', 'bond').price).toBeCloseTo(508.77);
  });

  it('uses the documented Twelve Data header and refuses mismatched symbols', async () => {
    const calls = [];
    const data = createPortfolioData({ apiKey: 'test-key', requestJson: async (...args) => {
      calls.push(args);
      return { symbol: 'AAPL', currency: 'USD', close: '190.5', datetime: '2026-12-17' };
    } });
    await expect(data.quote('twelve-data', 'AAPL', 'stock')).resolves.toMatchObject({ price: 190.5, currency: 'USD' });
    expect(calls[0][1]).toEqual({ Authorization: 'apikey test-key' });
    await expect(data.quote('twelve-data', 'MSFT', 'stock')).rejects.toThrow(/другой инструмент/);
  });

  it('deduplicates concurrent quote requests', async () => {
    let calls = 0;
    const data = createPortfolioData({ apiKey: 'test-key', requestJson: async () => {
      calls += 1;
      await Promise.resolve();
      return { symbol: 'AAPL', currency: 'USD', close: '190.5' };
    } });
    const [first, second] = await Promise.all([
      data.quote('twelve-data', 'AAPL', 'stock'),
      data.quote('twelve-data', 'AAPL', 'stock'),
    ]);
    expect(first).toEqual(second);
    expect(calls).toBe(1);
  });

  it('requires a key for international quotes and validates source parameters', async () => {
    const data = createPortfolioData({ apiKey: '' });
    await expect(data.quote('twelve-data', 'AAPL', 'stock')).rejects.toMatchObject({ status: 503 });
    await expect(data.quote('moex', '../SBER', 'stock')).rejects.toMatchObject({ status: 400 });
    await expect(data.quote('binance', 'AAPL', 'stock')).rejects.toMatchObject({ status: 400 });
  });

  it('converts FX rates to the requested base and marks cached fallback stale', async () => {
    let time = 0;
    let fail = false;
    const data = createPortfolioData({ now: () => time, requestJson: async () => {
      if (fail) throw new Error('offline');
      return [
        { base: 'RUB', quote: 'USD', rate: 0.012, date: '2026-12-17' },
        { base: 'RUB', quote: 'EUR', rate: 0.011, date: '2026-12-17' },
        { base: 'RUB', quote: 'USDT', rate: 0.0121, date: '2026-12-16' },
      ];
    } });
    const first = await data.fx('RUB');
    expect(first.rates.USD).toBeCloseTo(83.333333);
    expect(first.rates.RUB).toBe(1);
    time += 60 * 60_000 + 1;
    fail = true;
    await expect(data.fx('RUB')).resolves.toMatchObject({ stale: true, rates: first.rates });
  });

  it('normalizes daily history in chronological order', async () => {
    const data = createPortfolioData({ apiKey: 'test-key', requestJson: async () => ({ meta: { symbol: 'AAPL' }, values: [
      { datetime: '2026-12-17', close: '191' },
      { datetime: '2026-12-16', close: '190' },
      { datetime: 'bad-date', close: '999' },
    ] }) });
    await expect(data.history('twelve-data', 'AAPL', 'stock')).resolves.toMatchObject({
      points: [{ date: '2026-12-16', close: 190 }, { date: '2026-12-17', close: 191 }],
    });
  });
});
