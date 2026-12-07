export interface Holding {
  symbol: string;
  quantity: number;
  averageEntry: number;
}

export interface AppState {
  schemaVersion: 1;
  watchlist: string[];
  holdings: Holding[];
  settings: { theme: 'light' | 'dark'; quoteAsset: 'USDT' };
  strategies: unknown[];
  paperAccounts: unknown[];
}
