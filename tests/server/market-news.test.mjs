import { describe, expect, it, vi } from 'vitest';
import { createMarketNews } from '../../server/market-news.mjs';

const feed = (items) => `<?xml version="1.0"?><rss><channel>${items}</channel></rss>`;
const item = (title, url) => `<item><title>${title}</title><link>${url}</link><pubDate>Wed, 16 Dec 2026 10:00:00 GMT</pubDate></item>`;

describe('market news', () => {
  it('combines asset and official macro feeds and caches the result', async () => {
    const requestXml = vi.fn(async (url) => url.includes('news.google.com')
      ? feed(item('SBER earnings', 'https://news.google.com/rss/articles/123'))
      : feed(item('Ставка сохранена', 'https://www.cbr.ru/press/keypr/123')));
    const news = createMarketNews({ requestXml, now: () => Date.UTC(2026, 11, 17) });
    const result = await news.search('SBER', 'Сбербанк', 'ru');
    expect(result.articles[0].title).toBe('SBER earnings');
    expect(result.macro[0].source).toBe('Банк России');
    expect(result.coverage).toEqual({ company: true, macro: true });
    await news.search('SBER', 'Сбербанк', 'ru');
    expect(requestXml).toHaveBeenCalledTimes(2);
  });

  it('rejects unsafe symbols and article links', async () => {
    const news = createMarketNews({ requestXml: async () => feed(item('bad', 'https://evil.example/')) });
    await expect(news.search('../x', 'Example', 'global')).rejects.toMatchObject({ status: 400 });
    expect((await news.search('AAPL', 'Apple', 'global')).articles).toEqual([]);
  });

  it('shows partial coverage and uses stale cache after a source failure', async () => {
    let failing = false;
    const news = createMarketNews({ requestXml: async (url) => {
      if (failing || url.includes('sec.gov')) throw Error('unavailable');
      return feed(item('Apple news', 'https://news.google.com/rss/articles/123'));
    }, now: () => failing ? Date.UTC(2026, 11, 18) : Date.UTC(2026, 11, 17) });
    expect((await news.search('AAPL', 'Apple', 'global')).coverage.macro).toBe(false);
    failing = true;
    expect((await news.search('AAPL', 'Apple', 'global')).stale).toBe(true);
  });
});
