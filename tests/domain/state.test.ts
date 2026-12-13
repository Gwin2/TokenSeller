import { describe, expect, it } from 'vitest';
import { createStateWriter } from '../../src/domain/state';
import type { AppState } from '../../src/domain/state';

const initial: AppState = {
  schemaVersion: 1,
  watchlist: ['BTCUSDT'],
  holdings: [],
  settings: { theme: 'dark', quoteAsset: 'USDT' },
  strategies: [],
  paperAccounts: [],
};

describe('state writes', () => {
  it('applies rapid changes to the latest saved state in order', async () => {
    let finishFirst: ((state: AppState) => void) | undefined;
    const sent: AppState[] = [];
    const persist = (state: AppState) => {
      sent.push(state);
      return sent.length === 1
        ? new Promise<AppState>((resolve) => { finishFirst = resolve; })
        : Promise.resolve(state);
    };
    const writer = createStateWriter(initial, persist);
    const first = writer((state) => ({ ...state, watchlist: [...state.watchlist, 'ETHUSDT'] }));
    const second = writer((state) => ({ ...state, settings: { ...state.settings, theme: 'light' } }));
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    finishFirst!(sent[0]);
    await expect(first).resolves.toMatchObject({ watchlist: ['BTCUSDT', 'ETHUSDT'] });
    await expect(second).resolves.toMatchObject({ watchlist: ['BTCUSDT', 'ETHUSDT'], settings: { theme: 'light' } });
    expect(sent).toHaveLength(2);
  });

  it('continues saving after a failed write', async () => {
    let attempts = 0;
    const writer = createStateWriter(initial, async (state) => {
      if (++attempts === 1) throw new Error('disk unavailable');
      return state;
    });
    await expect(writer((state) => ({ ...state, watchlist: ['ETHUSDT'] }))).rejects.toThrow('disk unavailable');
    await expect(writer((state) => ({ ...state, watchlist: ['SOLUSDT'] }))).resolves.toMatchObject({ watchlist: ['SOLUSDT'] });
  });
});
