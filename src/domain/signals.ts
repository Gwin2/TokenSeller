import { ema, rsi, sma } from './indicators';
import type { Candle } from './market';
import { validateStrategy } from './strategy';
import type { IndicatorSource, Strategy, StrategyCondition, ValueSource } from './strategy';

export interface SignalEvaluator {
  entryAt(index: number): boolean;
  exitAt(index: number): boolean;
}

export function createSignalEvaluator(strategyInput: Strategy, candles: Candle[]): SignalEvaluator {
  const strategy = validateStrategy(strategyInput);
  const closes = candles.map((candle) => candle.close);
  const seriesCache = new Map<string, Array<number | null>>();
  const sourceKey = (source: ValueSource) => source.type === 'price' ? 'price' : `${source.name}:${source.period}`;
  const seriesFor = (source: ValueSource) => {
    const key = sourceKey(source);
    let series = seriesCache.get(key);
    if (!series) {
      series = source.type === 'price'
        ? closes
        : calculateIndicator(source, closes);
      seriesCache.set(key, series);
    }
    return series;
  };
  const matches = (conditions: StrategyCondition[], index: number) => conditions.every((condition) => {
    const leftSeries = seriesFor(condition.left);
    const rightSeries = typeof condition.right === 'number' ? undefined : seriesFor(condition.right);
    const left = leftSeries[index];
    const right = typeof condition.right === 'number' ? condition.right : rightSeries![index];
    if (left === null || left === undefined || right === null || right === undefined) return false;
    if (condition.operator === 'gt') return left > right;
    if (condition.operator === 'lt') return left < right;
    if (index <= 0) return false;
    const previousLeft = leftSeries[index - 1];
    const previousRight = typeof condition.right === 'number' ? condition.right : rightSeries![index - 1];
    if (previousLeft === null || previousLeft === undefined || previousRight === null || previousRight === undefined) return false;
    return condition.operator === 'crossAbove'
      ? previousLeft <= previousRight && left > right
      : previousLeft >= previousRight && left < right;
  });
  return {
    entryAt: (index) => matches(strategy.entry, index),
    exitAt: (index) => matches(strategy.exit, index),
  };
}

function calculateIndicator(source: IndicatorSource, closes: number[]): Array<number | null> {
  if (source.name === 'sma') return sma(closes, source.period);
  if (source.name === 'ema') return ema(closes, source.period);
  return rsi(closes, source.period);
}
