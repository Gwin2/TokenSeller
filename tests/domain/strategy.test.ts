import { describe, expect, it } from 'vitest';
import { parseStrategyJson, validateStrategy } from '../../src/domain/strategy';

const valid = {
  schemaVersion: 1,
  id: 'sma-cross',
  name: 'SMA cross',
  symbol: 'BTCUSDT',
  interval: '1h',
  positionSizePct: 10,
  entry: [{ left: { type: 'price' }, operator: 'crossAbove', right: { type: 'indicator', name: 'sma', period: 20 } }],
  exit: [{ left: { type: 'price' }, operator: 'crossBelow', right: { type: 'indicator', name: 'sma', period: 20 } }],
};

describe('strategy validation', () => {
  it('rejects unknown fields and executable-looking imports', () => {
    expect(() => validateStrategy({ ...valid, code: 'process.exit()' })).toThrow(/unknown field/i);
    expect(() => parseStrategyJson('{"schemaVersion":1,"name":"x","code":"alert(1)"}')).toThrow();
  });

  it('accepts only known indicators, operators, symbols, and sizing bounds', () => {
    expect(validateStrategy(valid)).toMatchObject({ name: 'SMA cross', positionSizePct: 10 });
    expect(() => validateStrategy({ ...valid, symbol: 'BTCUSDT;DROP' })).toThrow();
    expect(() => validateStrategy({ ...valid, positionSizePct: 101 })).toThrow();
    expect(() => validateStrategy({ ...valid, entry: [{ left: { type: 'indicator', name: 'eval', period: 1 }, operator: 'gt', right: 0 }] })).toThrow();
  });

  it('round-trips validated JSON and rejects oversized input', () => {
    expect(parseStrategyJson(JSON.stringify(valid))).toMatchObject({ id: 'sma-cross', symbol: 'BTCUSDT' });
    expect(() => parseStrategyJson(' '.repeat(16_385))).toThrow(/bytes/i);
  });
});
