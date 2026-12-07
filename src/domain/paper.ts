import type { BacktestTrade } from './backtest';
import { validateCandles } from './backtest';
import type { Candle } from './market';
import { createSignalEvaluator } from './signals';
import { validateStrategy } from './strategy';
import type { Strategy } from './strategy';

export const PAPER_HISTORY_LIMIT = 501;
export const PAPER_LEDGER_LIMIT = 50;
const PAPER_IMPORT_LEDGER_LIMIT = 250;

export interface PaperPosition {
  entryTime: number;
  entryPrice: number;
  quantity: number;
  entryCost: number;
  entryFee: number;
  entrySlippage: number;
}

export interface PaperAccount {
  schemaVersion: 1;
  id: string;
  name: string;
  strategy: Strategy;
  initialBalance: number;
  quoteBalance: number;
  feeRate: number;
  slippageRate: number;
  createdAt: number;
  status: 'running' | 'paused';
  pauseReason: string | null;
  pendingAction: 'entry' | 'exit' | null;
  lastProcessedCloseTime: number;
  lastClose: number;
  history: Candle[];
  position: PaperPosition | null;
  ledger: BacktestTrade[];
  closedTradeCount: number;
  winCount: number;
  totalCosts: number;
}

export interface CreatePaperAccountOptions {
  id: string;
  name: string;
  strategy: Strategy;
  initialBalance: number;
  seedCandles: Candle[];
  feeRate?: number;
  slippageRate?: number;
  createdAt?: number;
}

const intervalMs: Record<string, number> = {
  '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000,
  '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000,
};

function validateRates(feeRate: number, slippageRate: number) {
  if (!Number.isFinite(feeRate) || feeRate < 0 || feeRate > 0.1) throw new RangeError('feeRate must be from 0 to 0.1');
  if (!Number.isFinite(slippageRate) || slippageRate < 0 || slippageRate >= 1) throw new RangeError('slippageRate must be from 0 to less than 1');
}

function firstGap(candles: Candle[], step: number): Candle | undefined {
  for (let index = 1; index < candles.length; index += 1) {
    if (candles[index].openTime !== candles[index - 1].openTime + step) return candles[index];
  }
  return undefined;
}

export function validatePaperAccount(input: PaperAccount): PaperAccount {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('paper account must be an object');
  const allowed = ['schemaVersion', 'id', 'name', 'strategy', 'initialBalance', 'quoteBalance', 'feeRate', 'slippageRate', 'createdAt', 'status', 'pauseReason', 'pendingAction', 'lastProcessedCloseTime', 'lastClose', 'history', 'position', 'ledger', 'closedTradeCount', 'winCount', 'totalCosts'];
  for (const key of Object.keys(input)) if (!allowed.includes(key)) throw new TypeError(`paper account contains unknown field "${key}"`);
  if (input.schemaVersion !== 1) throw new TypeError('paper account schemaVersion must be 1');
  if (typeof input.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.id)) throw new TypeError('paper account id is invalid');
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80) throw new TypeError('paper account name is invalid');
  const strategy = validateStrategy(input.strategy);
  if (!Number.isFinite(input.initialBalance) || input.initialBalance <= 0 || !Number.isFinite(input.quoteBalance) || input.quoteBalance < 0) {
    throw new TypeError('paper account balances must be finite and non-negative');
  }
  validateRates(input.feeRate, input.slippageRate);
  if (!Number.isFinite(input.createdAt) || !Number.isFinite(input.lastProcessedCloseTime) || !Number.isFinite(input.lastClose) || input.lastClose <= 0) {
    throw new TypeError('paper account timestamps and last price must be finite');
  }
  if (!['running', 'paused'].includes(input.status) || !(input.pauseReason === null || typeof input.pauseReason === 'string') ||
      !(input.pendingAction === null || ['entry', 'exit'].includes(input.pendingAction))) {
    throw new TypeError('paper account state is invalid');
  }
  if ((input.status === 'running' && input.pauseReason !== null) || (input.status === 'paused' && !input.pauseReason)) {
    throw new TypeError('paper account status and pause reason do not match');
  }
  validateCandles(input.history, 2);
  if (input.history.length > PAPER_HISTORY_LIMIT || input.history.at(-1)!.closeTime !== input.lastProcessedCloseTime || input.history.at(-1)!.close !== input.lastClose) {
    throw new TypeError('paper account checkpoint does not match candle history');
  }
  if (input.status === 'running' && firstGap(input.history, intervalMs[strategy.interval])) {
    throw new TypeError('running paper account contains a candle gap');
  }
  if (!Array.isArray(input.ledger) || input.ledger.length > PAPER_IMPORT_LEDGER_LIMIT || !Number.isFinite(input.totalCosts) || input.totalCosts < 0) {
    throw new TypeError('paper account ledger or costs are invalid');
  }
  const closedTradeCount = input.closedTradeCount ?? input.ledger.length;
  const retainedWins = input.ledger.filter((trade) => trade && typeof trade.netPnl === 'number' && trade.netPnl > 0).length;
  const winCount = input.winCount ?? retainedWins;
  if (!Number.isSafeInteger(closedTradeCount) || closedTradeCount < input.ledger.length ||
      !Number.isSafeInteger(winCount) || winCount < retainedWins || winCount > closedTradeCount) {
    throw new TypeError('paper account trade counters are invalid');
  }
  let previousExitTime = -Infinity;
  for (const trade of input.ledger) {
    const tradeKeys = ['entryTime', 'exitTime', 'entryPrice', 'exitPrice', 'quantity', 'entryCost', 'exitProceeds', 'fees', 'slippageCost', 'netPnl', 'returnPct'];
    if (!trade || typeof trade !== 'object' || Array.isArray(trade)) throw new TypeError('paper ledger trade must be an object');
    for (const key of Object.keys(trade)) if (!tradeKeys.includes(key)) throw new TypeError(`paper trade contains unknown field "${key}"`);
    if (![trade.entryTime, trade.exitTime, trade.entryPrice, trade.exitPrice, trade.quantity, trade.entryCost, trade.exitProceeds, trade.fees, trade.slippageCost, trade.netPnl, trade.returnPct].every(Number.isFinite) ||
        trade.entryTime < previousExitTime || trade.exitTime <= trade.entryTime || trade.entryPrice <= 0 || trade.exitPrice <= 0 || trade.quantity <= 0 ||
        trade.entryCost <= 0 || trade.exitProceeds < 0 || trade.fees < 0 || trade.slippageCost < 0) {
      throw new TypeError('paper ledger trade is invalid');
    }
    previousExitTime = trade.exitTime;
  }
  if (input.position) {
    const position = input.position;
    const positionKeys = ['entryTime', 'entryPrice', 'quantity', 'entryCost', 'entryFee', 'entrySlippage'];
    for (const key of Object.keys(position)) if (!positionKeys.includes(key)) throw new TypeError(`paper position contains unknown field "${key}"`);
    if (!Number.isFinite(position.entryTime) || !Number.isFinite(position.entryPrice) || position.entryPrice <= 0 ||
        !Number.isFinite(position.quantity) || position.quantity <= 0 || !Number.isFinite(position.entryCost) || position.entryCost <= 0 ||
        !Number.isFinite(position.entryFee) || position.entryFee < 0 || !Number.isFinite(position.entrySlippage) || position.entrySlippage < 0 ||
        position.entryTime < previousExitTime) {
      throw new TypeError('paper account position is invalid');
    }
  }
  if ((input.pendingAction === 'entry' && input.position !== null) || (input.pendingAction === 'exit' && input.position === null)) {
    throw new TypeError('paper account pending action conflicts with its position');
  }
  return { ...input, strategy, ledger: input.ledger.slice(-PAPER_LEDGER_LIMIT), closedTradeCount, winCount };
}

export function createPaperAccount(options: CreatePaperAccountOptions): PaperAccount {
  const strategy = validateStrategy(options.strategy);
  const feeRate = options.feeRate ?? 0.001;
  const slippageRate = options.slippageRate ?? 0.0005;
  validateRates(feeRate, slippageRate);
  if (typeof options.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(options.id)) throw new TypeError('id is invalid');
  if (typeof options.name !== 'string' || !options.name.trim() || options.name.trim().length > 80) throw new TypeError('name must contain 1–80 characters');
  if (!Number.isFinite(options.initialBalance) || options.initialBalance <= 0) throw new RangeError('initialBalance must be positive and finite');
  validateCandles(options.seedCandles, 2);
  const step = intervalMs[strategy.interval];
  const last = options.seedCandles.at(-1)!;
  const gap = firstGap(options.seedCandles, step);
  const account: PaperAccount = {
    schemaVersion: 1,
    id: options.id,
    name: options.name.trim(),
    strategy,
    initialBalance: options.initialBalance,
    quoteBalance: options.initialBalance,
    feeRate,
    slippageRate,
    createdAt: options.createdAt ?? Date.now(),
    status: gap ? 'paused' : 'running',
    pauseReason: gap ? `Нет свечи с интервалом ${strategy.interval} перед ${new Date(gap.openTime).toLocaleString('ru-RU')}.` : null,
    pendingAction: null,
    lastProcessedCloseTime: last.closeTime,
    lastClose: last.close,
    history: options.seedCandles.slice(-PAPER_HISTORY_LIMIT),
    position: null,
    ledger: [],
    closedTradeCount: 0,
    winCount: 0,
    totalCosts: 0,
  };
  return validatePaperAccount(account);
}

export function advancePaperAccount(accountInput: PaperAccount, closedCandles: Candle[]): PaperAccount {
  const account = validatePaperAccount(accountInput);
  if (!Array.isArray(closedCandles)) throw new TypeError('closedCandles must be an array');
  if (account.status !== 'running' || closedCandles.length === 0) return accountInput;
  const newCandles = closedCandles.filter((candle) => candle.openTime > account.lastProcessedCloseTime);
  if (!newCandles.length) return accountInput;
  validateCandles(newCandles, 1);
  const all = [...account.history, ...newCandles];
  validateCandles(all, 2);
  const gap = firstGap(all, intervalMs[account.strategy.interval]);
  if (gap) {
    return { ...accountInput, status: 'paused', pauseReason: `Нет непрерывной истории: пропущена свеча перед ${new Date(gap.openTime).toLocaleString('ru-RU')}.` };
  }

  const signals = createSignalEvaluator(account.strategy, all);
  const historyStart = account.history.length;
  const ledger = [...account.ledger];
  let closedTradeCount = account.closedTradeCount;
  let winCount = account.winCount;
  let quoteBalance = account.quoteBalance;
  let position = account.position ? { ...account.position } : null;
  let pendingAction = account.pendingAction;
  let lastProcessedCloseTime = account.lastProcessedCloseTime;
  let lastClose = account.lastClose;
  let totalCosts = account.totalCosts;
  let status: PaperAccount['status'] = 'running';
  let pauseReason: string | null = null;
  let processed = 0;

  for (let index = historyStart; index < all.length; index += 1) {
    const candle = all[index];
    if (pendingAction === 'entry' && !position && quoteBalance > 0) {
      const entryPrice = candle.open * (1 + account.slippageRate);
      const budget = quoteBalance * (account.strategy.positionSizePct / 100);
      let quantity = budget / (entryPrice * (1 + account.feeRate));
      let notional = quantity * entryPrice;
      let entryFee = notional * account.feeRate;
      let entryCost = notional + entryFee;
      if (entryCost > quoteBalance) {
        quantity *= quoteBalance / entryCost;
        notional = quantity * entryPrice;
        entryFee = notional * account.feeRate;
        entryCost = notional + entryFee;
      }
      if (quantity > 0 && Number.isFinite(entryCost) && entryCost <= quoteBalance) {
        const entrySlippage = quantity * (entryPrice - candle.open);
        quoteBalance = Math.max(0, quoteBalance - entryCost);
        totalCosts += entryFee + entrySlippage;
        position = { entryTime: candle.openTime, entryPrice, quantity, entryCost, entryFee, entrySlippage };
      }
    } else if (pendingAction === 'exit' && position) {
      const exitPrice = candle.open * (1 - account.slippageRate);
      const notional = position.quantity * exitPrice;
      const exitFee = notional * account.feeRate;
      const exitProceeds = notional - exitFee;
      const exitSlippage = position.quantity * (candle.open - exitPrice);
      quoteBalance += exitProceeds;
      const fees = position.entryFee + exitFee;
      const slippageCost = position.entrySlippage + exitSlippage;
      totalCosts += exitFee + exitSlippage;
      const netPnl = exitProceeds - position.entryCost;
      closedTradeCount += 1;
      if (netPnl > 0) winCount += 1;
      ledger.push({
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
      if (ledger.length > PAPER_LEDGER_LIMIT) ledger.shift();
      position = null;
    }
    pendingAction = null;
    pendingAction = position
      ? (signals.exitAt(index) ? 'exit' : null)
      : (signals.entryAt(index) ? 'entry' : null);
    lastProcessedCloseTime = candle.closeTime;
    lastClose = candle.close;
    processed += 1;
  }

  const processedHistory = all.slice(0, historyStart + processed).slice(-PAPER_HISTORY_LIMIT);
  const lastProcessed = processedHistory.at(-1);
  return validatePaperAccount({
    ...account,
    status,
    pauseReason,
    pendingAction,
    quoteBalance,
    position,
    ledger,
    closedTradeCount,
    winCount,
    totalCosts,
    lastProcessedCloseTime: lastProcessed?.closeTime ?? account.lastProcessedCloseTime,
    lastClose: lastProcessed?.close ?? account.lastClose,
    history: processedHistory.length >= 2 ? processedHistory : account.history,
  });
}

export function paperEquity(account: PaperAccount) {
  return account.quoteBalance + (account.position ? account.position.quantity * account.lastClose : 0);
}
