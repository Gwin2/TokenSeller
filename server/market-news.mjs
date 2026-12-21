import { XMLParser } from 'fast-xml-parser';

const parser = new XMLParser({ trimValues: true, processEntities: true });
const feeds = {
  ru: { url: 'https://www.cbr.ru/rss/eventrss', name: 'Банк России' },
  global: { url: 'https://www.sec.gov/news/pressreleases.rss', name: 'SEC' },
};

function newsError(message, status = 502) {
  return Object.assign(new Error(message), { status });
}

async function fetchXml(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'TokenSeller/0.1 (public market research; github.com/Gwin2/TokenSeller)' },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw newsError(`Лента новостей ответила HTTP ${response.status}`);
  if (Number(response.headers.get('content-length')) > 1024 * 1024) throw newsError('Лента новостей слишком большая');
  const xml = await response.text();
  if (xml.length > 1024 * 1024) throw newsError('Лента новостей слишком большая');
  return xml;
}

function parseFeed(xml, source) {
  const parsed = parser.parse(xml);
  const raw = parsed?.rss?.channel?.item;
  if (!raw) return [];
  return (Array.isArray(raw) ? raw : [raw]).flatMap((item) => {
    const title = String(item.title ?? '').trim().slice(0, 300);
    const url = String(item.link ?? '').trim();
    const timestamp = Date.parse(String(item.pubDate ?? ''));
    if (!title || !Number.isFinite(timestamp)) return [];
    let address;
    try { address = new URL(url); } catch { return []; }
    if (address.protocol !== 'https:' || !['news.google.com', 'www.cbr.ru', 'cbr.ru', 'www.sec.gov', 'sec.gov'].includes(address.hostname)) return [];
    return [{ title, url: address.href, source, publishedAt: new Date(timestamp).toISOString() }];
  });
}

export function createMarketNews({ requestXml = fetchXml, now = Date.now } = {}) {
  const cache = new Map();
  const pending = new Map();
  async function cached(key, load) {
    const previous = cache.get(key);
    if (previous && now() - previous.at < 15 * 60_000) return previous.value;
    if (pending.has(key)) return pending.get(key);
    const request = (async () => {
      try {
        const value = await load();
        cache.set(key, { value, at: now() });
        return value;
      } catch (error) {
        if (previous) return { ...previous.value, stale: true };
        throw error;
      } finally { pending.delete(key); }
    })();
    pending.set(key, request);
    return request;
  }
  async function search(symbol, name, market) {
    if (!/^[A-Z0-9._:-]{1,32}$/.test(symbol) ||
        typeof name !== 'string' || name.length > 80 || !/^[\p{L}\p{N} ._:-]*$/u.test(name) ||
        !['ru', 'global'].includes(market)) throw newsError('Некорректный запрос новостей', 400);
    const query = encodeURIComponent(name ? `"${name}" OR ${symbol} when:7d` : `${symbol} when:7d`);
    const url = `https://news.google.com/rss/search?q=${query}&hl=${market === 'ru' ? 'ru&gl=RU&ceid=RU:ru' : 'en-US&gl=US&ceid=US:en'}`;
    return cached(`${symbol}:${market}`, async () => {
      const results = await Promise.allSettled([
        requestXml(url),
        requestXml(feeds[market].url),
      ]);
      const articles = results[0].status === 'fulfilled' ? parseFeed(results[0].value, 'Google News') : [];
      const macro = results[1].status === 'fulfilled' ? parseFeed(results[1].value, feeds[market].name) : [];
      if (results.every((result) => result.status === 'rejected')) throw newsError('Новостные источники недоступны');
      return {
        symbol,
        fetchedAt: new Date(now()).toISOString(),
        articles: articles.slice(0, 8),
        macro: macro.slice(0, 5),
        coverage: { company: results[0].status === 'fulfilled', macro: results[1].status === 'fulfilled' },
      };
    });
  }
  return { search };
}
