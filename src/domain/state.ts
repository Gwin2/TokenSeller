export interface Holding {
  symbol: string;
  quantity: number;
  averageEntry: number;
}

export type AssetType = 'crypto' | 'stock' | 'etf' | 'bond' | 'cash' | 'real-estate' | 'other';
export type AssetCurrency = 'USD' | 'EUR' | 'RUB' | 'USDT';
export type QuoteSource = 'manual' | 'binance' | 'moex' | 'twelve-data';

export interface PortfolioAsset {
  id: string;
  type: AssetType;
  name: string;
  symbol: string;
  currency: AssetCurrency;
  quantity: number;
  averageEntry: number;
  currentPrice: number;
  quoteSource: QuoteSource;
}

export interface PortfolioState {
  baseCurrency: Exclude<AssetCurrency, 'USDT'>;
  assets: PortfolioAsset[];
  targetWeights?: Record<string, number>;
}

export interface AppState {
  schemaVersion: 1;
  watchlist: string[];
  holdings: Holding[];
  portfolio?: PortfolioState;
  settings: { theme: 'light' | 'dark'; quoteAsset: 'USDT' };
  strategies: unknown[];
  paperAccounts: unknown[];
}

export type StateChange = (current: AppState) => AppState;

export function createStateWriter(initial: AppState, persist: (state: AppState) => Promise<AppState>) {
  let current = initial;
  let pending: Promise<unknown> = Promise.resolve();
  return (change: StateChange): Promise<AppState> => {
    const write = pending.then(async () => {
      current = await persist(change(current));
      return current;
    });
    pending = write.catch(() => {});
    return write;
  };
}
