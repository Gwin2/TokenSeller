import { isUsdtSymbol } from './market';

export const MAX_STRATEGY_JSON_BYTES = 16 * 1024;

export type IndicatorName = 'sma' | 'ema' | 'rsi';
export type Operator = 'lt' | 'gt' | 'crossAbove' | 'crossBelow';

export interface PriceSource {
  type: 'price';
}

export interface IndicatorSource {
  type: 'indicator';
  name: IndicatorName;
  period: number;
}

export type ValueSource = PriceSource | IndicatorSource;
export type Operand = ValueSource | number;

export interface StrategyCondition {
  left: ValueSource;
  operator: Operator;
  right: Operand;
}

export interface Strategy {
  schemaVersion: 1;
  id: string;
  name: string;
  symbol: string;
  interval: string;
  positionSizePct: number;
  entry: StrategyCondition[];
  exit: StrategyCondition[];
}

const strategyKeys = ['schemaVersion', 'id', 'name', 'symbol', 'interval', 'positionSizePct', 'entry', 'exit'];
const intervals = new Set(['1m', '5m', '15m', '30m', '1h', '4h', '1d']);
const operators = new Set<Operator>(['lt', 'gt', 'crossAbove', 'crossBelow']);
const indicatorNames = new Set<IndicatorName>(['sma', 'ema', 'rsi']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function assertOnlyKeys(value: Record<string, unknown>, allowed: string[], label: string) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new TypeError(`${label} contains unknown field "${key}"`);
  }
}

function validateSource(value: unknown, label: string): ValueSource {
  if (!isRecord(value)) throw new TypeError(`${label} must be a value source`);
  if (value.type === 'price') {
    assertOnlyKeys(value, ['type'], label);
    return { type: 'price' };
  }
  if (value.type !== 'indicator') throw new TypeError(`${label}.type must be price or indicator`);
  assertOnlyKeys(value, ['type', 'name', 'period'], label);
  if (typeof value.name !== 'string' || !indicatorNames.has(value.name as IndicatorName)) {
    throw new TypeError(`${label}.name is not an allowed indicator`);
  }
  if (!Number.isInteger(value.period) || (value.period as number) < 2 || (value.period as number) > 500) {
    throw new TypeError(`${label}.period must be an integer from 2 to 500`);
  }
  if (value.name === 'rsi' && (value.period as number) > 100) {
    throw new TypeError(`${label}.period for RSI must be from 2 to 100`);
  }
  return { type: 'indicator', name: value.name as IndicatorName, period: value.period as number };
}

function validateOperand(value: unknown, label: string): Operand {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${label} must be finite`);
    return value;
  }
  return validateSource(value, label);
}

function validateConditions(value: unknown, label: string): StrategyCondition[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) {
    throw new TypeError(`${label} must contain 1–10 conditions`);
  }
  return value.map((condition, index) => {
    const itemLabel = `${label}[${index}]`;
    if (!isRecord(condition)) throw new TypeError(`${itemLabel} must be an object`);
    assertOnlyKeys(condition, ['left', 'operator', 'right'], itemLabel);
    const left = validateSource(condition.left, `${itemLabel}.left`);
    if (typeof condition.operator !== 'string' || !operators.has(condition.operator as Operator)) {
      throw new TypeError(`${itemLabel}.operator is not allowed`);
    }
    const right = validateOperand(condition.right, `${itemLabel}.right`);
    return { left, operator: condition.operator as Operator, right };
  });
}

export function validateStrategy(input: unknown): Strategy {
  if (!isRecord(input)) throw new TypeError('strategy must be an object');
  assertOnlyKeys(input, strategyKeys, 'strategy');
  if (input.schemaVersion !== 1) throw new TypeError('schemaVersion must be 1');
  if (typeof input.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.id)) {
    throw new TypeError('id must contain 1–64 letters, numbers, underscores, or hyphens');
  }
  if (typeof input.name !== 'string' || input.name.trim().length < 1 || input.name.trim().length > 80) {
    throw new TypeError('name must contain 1–80 characters');
  }
  if (typeof input.symbol !== 'string' || !isUsdtSymbol(input.symbol)) {
    throw new TypeError('symbol must be a USDT spot pair');
  }
  if (typeof input.interval !== 'string' || !intervals.has(input.interval)) {
    throw new TypeError('interval is not supported');
  }
  if (typeof input.positionSizePct !== 'number' || !Number.isFinite(input.positionSizePct) ||
      input.positionSizePct < 1 || input.positionSizePct > 100) {
    throw new TypeError('positionSizePct must be from 1 to 100');
  }
  return {
    schemaVersion: 1,
    id: input.id,
    name: input.name.trim(),
    symbol: input.symbol,
    interval: input.interval,
    positionSizePct: input.positionSizePct,
    entry: validateConditions(input.entry, 'entry'),
    exit: validateConditions(input.exit, 'exit'),
  };
}

export function parseStrategyJson(text: string): Strategy {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > MAX_STRATEGY_JSON_BYTES) {
    throw new TypeError(`strategy JSON exceeds ${MAX_STRATEGY_JSON_BYTES} bytes`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TypeError('strategy JSON is invalid');
  }
  return validateStrategy(parsed);
}

export function exportStrategyJson(strategy: Strategy): string {
  return JSON.stringify(validateStrategy(strategy), null, 2);
}
