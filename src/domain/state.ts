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
