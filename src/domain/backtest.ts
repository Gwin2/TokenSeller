import type { Candle } from './market';
import { createSignalEvaluator } from './signals';
import { validateStrategy } from './strategy';
import type { Strategy } from './strategy';

export interface BacktestTrade {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  entryCost: number;
  exitProceeds: number;
  fees: number;
  slippageCost: number;
  netPnl: number;
  returnPct: number;
}

export interface OpenPosition {
  entryTime: number;
  entryPrice: number;
  quantity: number;
  entryCost: number;
  fees: number;
  slippageCost: number;
  marketValue: number;
}

export interface EquityPoint {
  time: number;
  equity: number;
  drawdownPct: number;
}

export interface BacktestResult {
  trades: BacktestTrade[];
  equityCurve: EquityPoint[];
  initialBalance: number;
  quoteBalance: number;
  finalEquity: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  totalCosts: number;
  openPosition?: OpenPosition;
}

export interface BacktestOptions {
  strategy: Strategy;
  candles: Candle[];
  initialBalance: number;
  feeRate?: number;
  slippageRate?: number;
}

interface Position {
  entryTime: number;
  entryPrice: number;
  quantity: number;
  entryCost: number;
  entryFee: number;
  entrySlippage: number;
}

export function validateCandles(candles: Candle[], minimum = 2) {
  if (!Array.isArray(candles) || candles.length < minimum) throw new TypeError(`candles must contain at least ${minimum} bar${minimum === 1 ? '' : 's'}`);
  let previousOpenTime = -Infinity;
  for (const candle of candles) {
    if (!candle || !Number.isFinite(candle.openTime) || !Number.isFinite(candle.closeTime) ||
        !Number.isFinite(candle.open) || !Number.isFinite(candle.high) || !Number.isFinite(candle.low) ||
        !Number.isFinite(candle.close) || !Number.isFinite(candle.volume)) {
      throw new TypeError('candles must contain finite OHLCV values and timestamps');
    }
    if (candle.openTime <= previousOpenTime || candle.closeTime < candle.openTime ||
        candle.open <= 0 || candle.high <= 0 || candle.low <= 0 || candle.close <= 0 || candle.volume < 0 ||
        candle.high < Math.max(candle.open, candle.close) || candle.low > Math.min(candle.open, candle.close) || candle.high < candle.low) {
      throw new TypeError('candles must be valid and strictly chronological');
    }
    previousOpenTime = candle.openTime;
  }
}

export function runBacktest(options: BacktestOptions): BacktestResult {
  const strategy = validateStrategy(options.strategy);
  validateCandles(options.candles);
  const initialBalance = options.initialBalance;
  const feeRate = options.feeRate ?? 0.001;
  const slippageRate = options.slippageRate ?? 0.0005;
  if (!Number.isFinite(initialBalance) || initialBalance <= 0) throw new RangeError('initialBalance must be positive and finite');
  if (!Number.isFinite(feeRate) || feeRate < 0 || feeRate > 0.1) throw new RangeError('feeRate must be from 0 to 0.1');
  if (!Number.isFinite(slippageRate) || slippageRate < 0 || slippageRate >= 1) throw new RangeError('slippageRate must be from 0 to less than 1');

  const signals = createSignalEvaluator(strategy, options.candles);
  let quoteBalance = initialBalance;
  let position: Position | undefined;
  let pending: 'entry' | 'exit' | undefined;
  let totalCosts = 0;
  let peakEquity = initialBalance;
  let maxDrawdownPct = 0;
  const trades: BacktestTrade[] = [];
  const equityCurve: EquityPoint[] = [];

  for (let index = 0; index < options.candles.length; index += 1) {
    const candle = options.candles[index];
    if (pending === 'entry' && !position && quoteBalance > 0) {
      const entryPrice = candle.open * (1 + slippageRate);
      const budget = quoteBalance * (strategy.positionSizePct / 100);
      let quantity = budget / (entryPrice * (1 + feeRate));
      let notional = quantity * entryPrice;
      let entryFee = notional * feeRate;
      let entryCost = notional + entryFee;
      if (entryCost > quoteBalance) {
        quantity *= quoteBalance / entryCost;
        notional = quantity * entryPrice;
        entryFee = notional * feeRate;
        entryCost = notional + entryFee;
      }
      if (quantity > 0 && Number.isFinite(entryCost) && entryCost <= quoteBalance) {
        const entrySlippage = quantity * (entryPrice - candle.open);
        quoteBalance = Math.max(0, quoteBalance - entryCost);
        totalCosts += entryFee + entrySlippage;
        position = { entryTime: candle.openTime, entryPrice, quantity, entryCost, entryFee, entrySlippage };
      }
    } else if (pending === 'exit' && position) {
      const exitPrice = candle.open * (1 - slippageRate);
      const notional = position.quantity * exitPrice;
      const exitFee = notional * feeRate;
      const exitProceeds = notional - exitFee;
      const exitSlippage = position.quantity * (candle.open - exitPrice);
      quoteBalance += exitProceeds;
      const fees = position.entryFee + exitFee;
      const slippageCost = position.entrySlippage + exitSlippage;
      totalCosts += exitFee + exitSlippage;
      const netPnl = exitProceeds - position.entryCost;
      trades.push({
        entryTime: position.entryTime,
        exitTime: candle.openTime,
        entryPrice: position.entryPrice,
        exitPrice,
        quantity: position.quantity,
        entryCost: position.entryCost,
        exitProceeds,
        fees,
        slippageCost,
        netPnl,
        returnPct: (netPnl / position.entryCost) * 100,
      });
      position = undefined;
    }
    pending = undefined;

    const equity = quoteBalance + (position ? position.quantity * candle.close : 0);
    peakEquity = Math.max(peakEquity, equity);
    const drawdownPct = peakEquity === 0 ? 0 : ((peakEquity - equity) / peakEquity) * 100;
    maxDrawdownPct = Math.max(maxDrawdownPct, drawdownPct);
    equityCurve.push({ time: candle.closeTime, equity, drawdownPct });

    if (index < options.candles.length - 1) {
      pending = position
        ? (signals.exitAt(index) ? 'exit' : undefined)
        : (signals.entryAt(index) ? 'entry' : undefined);
    }
  }

  const lastClose = options.candles.at(-1)!.close;
  const finalEquity = quoteBalance + (position ? position.quantity * lastClose : 0);
  const winners = trades.filter((trade) => trade.netPnl > 0).length;
  const openPosition: OpenPosition | undefined = position ? {
    entryTime: position.entryTime,
    entryPrice: position.entryPrice,
    quantity: position.quantity,
    entryCost: position.entryCost,
    fees: position.entryFee,
    slippageCost: position.entrySlippage,
    marketValue: position.quantity * lastClose,
  } : undefined;
  return {
    trades,
    equityCurve,
    initialBalance,
    quoteBalance,
    finalEquity,
    totalReturnPct: ((finalEquity - initialBalance) / initialBalance) * 100,
    maxDrawdownPct,
    winRatePct: trades.length ? (winners / trades.length) * 100 : 0,
    totalCosts,
    ...(openPosition ? { openPosition } : {}),
  };
}
