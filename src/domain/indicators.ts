export type IndicatorSeries = Array<number | null>;

export interface MacdSeries {
  macd: IndicatorSeries;
  signal: IndicatorSeries;
  histogram: IndicatorSeries;
}

export interface BollingerSeries {
  lower: IndicatorSeries;
  middle: IndicatorSeries;
  upper: IndicatorSeries;
}

function validate(values: number[], period: number) {
  if (!Number.isInteger(period) || period <= 0) throw new RangeError('period must be a positive integer');
  if (!Array.isArray(values) || values.some((value) => !Number.isFinite(value))) {
    throw new TypeError('values must be an array of finite numbers');
  }
}

function validateSeries(values: number[]) {
  if (!Array.isArray(values) || values.some((value) => !Number.isFinite(value))) {
    throw new TypeError('values must be an array of finite numbers');
  }
}

export function sma(values: number[], period: number): IndicatorSeries {
  validate(values, period);
  const result: IndicatorSeries = Array(values.length).fill(null);
  let sum = 0;
  for (let index = 0; index < values.length; index += 1) {
    sum += values[index];
    if (index >= period) sum -= values[index - period];
    if (index >= period - 1) result[index] = sum / period;
  }
  return result;
}

export function ema(values: number[], period: number): IndicatorSeries {
  validate(values, period);
  const result: IndicatorSeries = Array(values.length).fill(null);
  if (values.length < period) return result;
  const alpha = 2 / (period + 1);
  let current = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  result[period - 1] = current;
  for (let index = period; index < values.length; index += 1) {
    current += alpha * (values[index] - current);
    result[index] = current;
  }
  return result;
}

export function rsi(values: number[], period: number): IndicatorSeries {
  validate(values, period);
  const result: IndicatorSeries = Array(values.length).fill(null);
  if (values.length <= period) return result;
  let averageGain = 0;
  let averageLoss = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = values[index] - values[index - 1];
    averageGain += Math.max(change, 0);
    averageLoss += Math.max(-change, 0);
  }
  averageGain /= period;
  averageLoss /= period;
  const value = () => averageLoss === 0
    ? (averageGain === 0 ? 50 : 100)
    : 100 - 100 / (1 + averageGain / averageLoss);
  result[period] = value();
  for (let index = period + 1; index < values.length; index += 1) {
    const change = values[index] - values[index - 1];
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    result[index] = value();
  }
  return result;
}

export function macd(values: number[], fastPeriod: number, slowPeriod: number, signalPeriod: number): MacdSeries {
  validateSeries(values);
  if (![fastPeriod, slowPeriod, signalPeriod].every((period) => Number.isInteger(period) && period > 0) || fastPeriod >= slowPeriod) {
    throw new RangeError('MACD periods must be positive integers with fast < slow');
  }
  const fast = ema(values, fastPeriod);
  const slow = ema(values, slowPeriod);
  const macdLine = values.map((_, index) => fast[index] === null || slow[index] === null ? null : fast[index]! - slow[index]!);
  const firstValid = slowPeriod - 1;
  const compact = macdLine.slice(firstValid).filter((value): value is number => value !== null);
  const compactSignal = ema(compact, signalPeriod);
  const signal: IndicatorSeries = Array(values.length).fill(null);
  compactSignal.forEach((value, index) => { signal[firstValid + index] = value; });
  const histogram = macdLine.map((value, index) => value === null || signal[index] === null ? null : value - signal[index]!);
  return { macd: macdLine, signal, histogram };
}

export function bollinger(values: number[], period: number, deviations = 2): BollingerSeries {
  validate(values, period);
  if (!Number.isFinite(deviations) || deviations <= 0) throw new RangeError('deviations must be a positive finite number');
  const middle = sma(values, period);
  const lower: IndicatorSeries = Array(values.length).fill(null);
  const upper: IndicatorSeries = Array(values.length).fill(null);
  for (let end = period - 1; end < values.length; end += 1) {
    const mean = middle[end]!;
    const window = values.slice(end - period + 1, end + 1);
    const variance = window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period;
    const spread = Math.sqrt(variance) * deviations;
    lower[end] = mean - spread;
    upper[end] = mean + spread;
  }
  return { lower, middle, upper };
}
