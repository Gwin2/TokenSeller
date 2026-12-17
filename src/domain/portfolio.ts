import type { AppState, AssetCurrency, AssetType, PortfolioAsset } from './state';

export interface PortfolioQuote {
  price: number;
  currency: AssetCurrency;
  source: string;
  asOf: string;
  stale?: boolean;
}

export interface PortfolioFx {
  base: Exclude<AssetCurrency, 'USDT'>;
  rates: Partial<Record<AssetCurrency, number>>;
  dates?: Partial<Record<AssetCurrency, string>>;
  stale?: boolean;
}

export interface PortfolioRow {
  id: string;
  type: AssetType;
  name: string;
  symbol: string;
  currency: AssetCurrency;
  quantity: number;
  averageEntry: number;
  price?: number;
  value?: number;
  pnl?: number;
  baseValue?: number;
  basePnl?: number;
  priceStatus: 'market' | 'stale' | 'manual' | 'missing';
  source: string;
  asOf: string;
  legacyIndex?: number;
}

function finitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function buildPortfolioSnapshot(
  state: AppState,
  quotes: Map<string, PortfolioQuote>,
  fx?: PortfolioFx,
) {
  const base = state.portfolio?.baseCurrency ?? 'RUB';
  const rows: PortfolioRow[] = [];
  const add = (asset: PortfolioAsset, legacyIndex?: number) => {
    const quote = quotes.get(asset.id);
    const usableQuote = quote && quote.currency === asset.currency && finitePositive(quote.price) ? quote : undefined;
    const price = usableQuote?.price ?? (legacyIndex === undefined ? asset.currentPrice : undefined);
    const rate = asset.currency === base ? 1 : fx?.base === base ? fx.rates[asset.currency] : undefined;
    const value = finitePositive(price) ? price * asset.quantity : undefined;
    const pnl = value === undefined ? undefined : value - asset.averageEntry * asset.quantity;
    rows.push({
      id: asset.id, type: asset.type, name: asset.name, symbol: asset.symbol, currency: asset.currency,
      quantity: asset.quantity, averageEntry: asset.averageEntry, price, value, pnl,
      baseValue: value !== undefined && finitePositive(rate) ? value * rate : undefined,
      basePnl: pnl !== undefined && finitePositive(rate) ? pnl * rate : undefined,
      priceStatus: usableQuote ? usableQuote.stale ? 'stale' : 'market' : legacyIndex === undefined ? 'manual' : 'missing',
      source: usableQuote?.source ?? (legacyIndex === undefined ? 'Ручная оценка' : 'Котировка недоступна'),
      asOf: usableQuote?.asOf ?? '', legacyIndex,
    });
  };
  state.holdings.forEach((holding, index) => add({
    id: `legacy:${index}`, type: 'crypto', name: holding.symbol.slice(0, -4), symbol: holding.symbol,
    currency: 'USDT', quantity: holding.quantity, averageEntry: holding.averageEntry,
    currentPrice: holding.averageEntry, quoteSource: 'binance',
  }, index));
  for (const asset of state.portfolio?.assets ?? []) add(asset);
  const complete = rows.every((row) => row.baseValue !== undefined);
  const totalBase = complete ? rows.reduce((sum, row) => sum + row.baseValue!, 0) : undefined;
  const pnlBase = complete ? rows.reduce((sum, row) => sum + row.basePnl!, 0) : undefined;
  const byCurrency = new Map<AssetCurrency, number>();
  for (const row of rows) if (row.value !== undefined) byCurrency.set(row.currency, (byCurrency.get(row.currency) ?? 0) + row.value);
  return { base, rows, complete, totalBase, pnlBase, byCurrency };
}
