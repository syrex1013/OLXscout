import fs from 'fs';
import path from 'path';
import puppeteer, { type Browser, type Page } from 'puppeteer';

export interface Coordinates {
  lat: number;
  lon: number;
}

export interface Listing {
  title: string;
  priceRaw: string;
  price: number | null;
  location: string;
  url: string | null;
  dist?: number | null;
  duration?: number | null;
}

export interface ScrapeOptions {
  url: string | null;
  query: string | null;
  category: string | null;
  cookiesPath: string;
  minPrice: number | null;
  maxPrice: number | null;
  maxRange: number | null;
  home: string;
  keywords: string;
  excluded: string;
  signal?: AbortSignal;
  onStatus?: (message: string) => void;
  onMatch?: (item: Listing) => void;
}

export interface ScrapeResult {
  results: Listing[];
  totalSeen: number;
  pageNum: number;
}

const geoCache: Record<string, Coordinates | null> = {};
const routeCache: Record<string, { km: number | null; minutes: number | null } | null> = {};
const listingGeoCache: Record<string, Coordinates | null> = {};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) {
    throw new Error('SCRAPE_ABORTED');
  }
};

const fetchJsonWithTimeout = async (url: string, headers: Record<string, string>, timeoutMs = 10000) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
};

const parseCoordsFromResults = (data: unknown): Coordinates | null => {
  const hit = Array.isArray(data) ? data[0] : null;
  if (!hit || typeof hit !== 'object') return null;
  const lat = Number.parseFloat(String((hit as { lat?: unknown }).lat));
  const lon = Number.parseFloat(String((hit as { lon?: unknown }).lon));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
};

const parseCoordsFromOpenMeteo = (data: unknown): Coordinates | null => {
  if (!data || typeof data !== 'object') return null;
  const hit = Array.isArray((data as { results?: unknown[] }).results)
    ? (data as { results: unknown[] }).results[0]
    : null;
  if (!hit || typeof hit !== 'object') return null;
  const lat = Number.parseFloat(String((hit as { latitude?: unknown }).latitude));
  const lon = Number.parseFloat(String((hit as { longitude?: unknown }).longitude));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
};

const parseCoordsFromPhoton = (data: unknown): Coordinates | null => {
  if (!data || typeof data !== 'object') return null;
  const features = (data as { features?: unknown[] }).features;
  const feature = Array.isArray(features) ? features[0] : null;
  if (!feature || typeof feature !== 'object') return null;
  const geometry = (feature as { geometry?: { coordinates?: unknown[] } }).geometry;
  const coordinates = geometry?.coordinates;
  if (!Array.isArray(coordinates)) return null;
  const lon = Number.parseFloat(String(coordinates[0]));
  const lat = Number.parseFloat(String(coordinates[1]));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
};

const geocode = async (place: string, signal?: AbortSignal): Promise<Coordinates | null> => {
  const key = place.toLowerCase();
  if (geoCache[key] !== undefined) return geoCache[key];

  const headers = {
    'Accept-Language': 'pl',
    'User-Agent': 'olx-cli-scraper/1.0',
  };
  const placeTrimmed = place.trim();
  const queries = [placeTrimmed, `${placeTrimmed}, Polska`, `${placeTrimmed}, Poland`];
  const providers = [
    {
      buildUrl: (q: string) =>
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=1`,
      parse: parseCoordsFromResults,
    },
    {
      buildUrl: (q: string) =>
        `https://geocode.maps.co/search?q=${encodeURIComponent(q)}&country=PL`,
      parse: parseCoordsFromResults,
    },
    {
      buildUrl: (q: string) =>
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=pl`,
      parse: parseCoordsFromOpenMeteo,
    },
    {
      buildUrl: (q: string) =>
        `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lang=pl&limit=1`,
      parse: parseCoordsFromPhoton,
    },
  ] as const;

  for (const q of queries) {
    for (const provider of providers) {
      throwIfAborted(signal);
      await delay(500);
      const data = await fetchJsonWithTimeout(provider.buildUrl(q), headers);
      const coords = provider.parse(data);
      if (coords) {
        geoCache[key] = coords;
        return coords;
      }
    }
  }

  geoCache[key] = null;
  return null;
};

const geocodeHome = async (location: string, signal?: AbortSignal): Promise<Coordinates | null> => {
  const latlon = location.match(/^(-?\d+\.?\d*),(-?\d+\.?\d*)$/);
  if (latlon) return { lat: +latlon[1], lon: +latlon[2] };
  return geocode(location, signal);
};

const drivingDistanceKm = async (a: Coordinates, b: Coordinates, signal?: AbortSignal) => {
  const key = `${a.lat.toFixed(5)},${a.lon.toFixed(5)}->${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
  if (routeCache[key] !== undefined) return routeCache[key];

  throwIfAborted(signal);
  await delay(500);
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`;
  const res = await fetch(url, { headers: { 'User-Agent': 'olx-cli-scraper/1.0' } });
  if (!res.ok) {
    routeCache[key] = null;
    return null;
  }

  const data = (await res.json()) as { routes?: Array<{ distance?: number; duration?: number }> };
  const meters = data?.routes?.[0]?.distance;
  const seconds = data?.routes?.[0]?.duration;
  const km = typeof meters === 'number' ? +(meters / 1000).toFixed(1) : null;
  const minutes = typeof seconds === 'number' ? Math.round(seconds / 60) : null;
  routeCache[key] = { km, minutes };
  return { km, minutes };
};

const fetchListingCoords = async (url: string | null, signal?: AbortSignal): Promise<Coordinates | null> => {
  if (!url) return null;
  if (listingGeoCache[url] !== undefined) return listingGeoCache[url];

  throwIfAborted(signal);
  await delay(300);
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    },
  });
  if (!res.ok) {
    listingGeoCache[url] = null;
    return null;
  }

  const html = await res.text();
  const stateMatch = html.match(/window\.__PRERENDERED_STATE__=\s*"((?:\\.|[^"\\])*)";/s);
  if (!stateMatch?.[1]) {
    listingGeoCache[url] = null;
    return null;
  }

  const stateStr = JSON.parse(`"${stateMatch[1]}"`) as string;
  const state = JSON.parse(stateStr) as { ad?: { ad?: { map?: { lat?: number; lon?: number } } } };
  const map = state?.ad?.ad?.map;
  const lat = map?.lat;
  const lon = map?.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number') {
    listingGeoCache[url] = null;
    return null;
  }

  const coords: Coordinates = { lat, lon };
  listingGeoCache[url] = coords;
  return coords;
};

const parseItems = async (page: Page): Promise<Listing[]> => {
  return await page.evaluate(() => {
    const cards: Array<{
      title: string;
      priceRaw: string;
      price: number | null;
      location: string;
      url: string | null;
    }> = [];
    const parsePriceLocal = (raw: string) => {
      if (!raw) return null;
      const normalized = raw
        .toLowerCase()
        .replace(/\u00a0/g, ' ')
        .replace(/do negocjacji/g, '')
        .trim();
      const match = normalized.match(/(\d[\d\s.,]*)/);
      if (!match) return null;

      const compact = match[1].replace(/\s/g, '');
      const sepMatches = compact.match(/[.,]/g) || [];
      let numberText = compact;

      if (sepMatches.length > 1) {
        const lastComma = compact.lastIndexOf(',');
        const lastDot = compact.lastIndexOf('.');
        const lastSepIndex = Math.max(lastComma, lastDot);
        const decimalPart = compact.slice(lastSepIndex + 1);
        if (decimalPart.length === 2) {
          numberText = `${compact.slice(0, lastSepIndex).replace(/[.,]/g, '')}.${decimalPart}`;
        } else {
          numberText = compact.replace(/[.,]/g, '');
        }
      } else if (sepMatches.length === 1) {
        const sepIndex = compact.search(/[.,]/);
        const fractional = compact.slice(sepIndex + 1);
        if (fractional.length === 3) {
          numberText = compact.replace(/[.,]/g, '');
        } else {
          numberText = compact.replace(',', '.');
        }
      }

      const parsed = Number.parseFloat(numberText);
      return Number.isFinite(parsed) ? parsed : null;
    };

    document.querySelectorAll('[data-cy="l-card"]').forEach((card) => {
      const titleEl = card.querySelector('[data-cy="ad-card-title"] h4');
      const title = titleEl ? titleEl.textContent?.trim() || '' : '';
      const priceEl = card.querySelector('[data-testid="ad-price"]');
      const priceRaw = priceEl ? priceEl.textContent?.replace(/do negocjacji/g, '').trim() || '' : '';
      const locationEl = card.querySelector('[data-testid="location-date"]');
      const location = locationEl ? locationEl.textContent?.split('-')[0].trim() || '' : '';
      const urlEl = card.querySelector('a[href*="/d/oferta/"]') as HTMLAnchorElement | null;
      const url = urlEl ? urlEl.href.split('?')[0] : null;

      if (title && url) {
        cards.push({ title, priceRaw, price: parsePriceLocal(priceRaw), location, url });
      }
    });
    return cards;
  });
};

const getNextUrl = async (page: Page): Promise<string | null> => {
  return await page.evaluate(() => {
    const link = document.querySelector('[data-cy="pagination-forward"]');
    if (!link) return null;
    const href = link.getAttribute('href');
    return href?.startsWith('http') ? href : `https://www.olx.pl${href}`;
  });
};

const sanitizeCategoryInput = (raw: string | null | undefined): string | null => {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed
    .replace(/^https?:\/\/www\.olx\.pl\//i, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
};

const splitWords = (text: string) => text.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);

export const scrapeOlx = async (options: ScrapeOptions): Promise<ScrapeResult> => {
  const {
    url,
    query,
    category,
    cookiesPath,
    minPrice,
    maxPrice,
    maxRange,
    home,
    keywords,
    excluded,
    signal,
    onStatus,
    onMatch,
  } = options;

  const normalizedCategory = sanitizeCategoryInput(category);
  const queryPath = query ? `q-${encodeURIComponent(query)}/` : null;
  const urlToScrape = url || (queryPath
    ? (normalizedCategory
      ? `https://www.olx.pl/${normalizedCategory}/${queryPath}`
      : `https://www.olx.pl/${queryPath}`)
    : null);

  if (!urlToScrape) {
    throw new Error('You must provide either a url or a query parameter.');
  }

  let cookies: unknown[] = [];
  if (fs.existsSync(cookiesPath)) {
    cookies = JSON.parse(fs.readFileSync(cookiesPath, 'utf8')) as unknown[];
  }

  onStatus?.(`Geocoding home "${home}"...`);
  const homeCoords = await geocodeHome(home, signal);
  if (maxRange !== null && !homeCoords) {
    throw new Error(`Could not geocode home location "${home}" required for range filter.`);
  }

  throwIfAborted(signal);
  onStatus?.('Launching browser...');
  const browser: Browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    );

    if (Array.isArray(cookies) && cookies.length > 0) {
      const normalizedCookies = cookies
        .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
        .map((c) => ({
          name: String(c.name ?? ''),
          value: String(c.value ?? ''),
          domain: String(c.domain ?? '.olx.pl'),
          path: String(c.path ?? '/'),
          httpOnly: Boolean(c.httpOnly),
          secure: Boolean(c.secure),
          ...(Number.isFinite(c.expirationDate as number) ? { expires: c.expirationDate as number } : {}),
        }))
        .filter((c) => c.name && c.value);

      if (normalizedCookies.length > 0) {
        await page.setCookie(...normalizedCookies);
      }
    }

    const results: Listing[] = [];
    let pageUrl: string | null = urlToScrape;
    let pageNum = 0;
    let totalSeen = 0;

    const keywordList = splitWords(keywords);
    const excludedList = splitWords(excluded);

    while (pageUrl) {
      throwIfAborted(signal);
      pageNum += 1;
      onStatus?.(`Scanning page ${pageNum}`);

      await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('[data-cy="l-card"]', { timeout: 10000 }).catch(() => {});

      const items = await parseItems(page);
      if (!items.length) break;
      totalSeen += items.length;

      const matched: Listing[] = [];
      for (const item of items) {
        throwIfAborted(signal);
        const titleLower = item.title.toLowerCase();
        if (excludedList.some((ex) => titleLower.includes(ex))) continue;
        if (keywordList.length > 0 && !keywordList.some((k) => titleLower.includes(k))) continue;
        if (minPrice !== null && (item.price === null || item.price < minPrice)) continue;
        if (maxPrice !== null && (item.price === null || item.price > maxPrice)) continue;

        const listingCoords = await fetchListingCoords(item.url, signal);
        const coords = listingCoords ?? (item.location ? await geocode(item.location, signal) : null);
        const dist = coords && homeCoords ? await drivingDistanceKm(homeCoords, coords, signal) : null;
        if (maxRange !== null && (dist === null || dist.km === null || dist.km > maxRange)) continue;

        const withDistance: Listing = {
          ...item,
          dist: dist?.km ?? null,
          duration: dist?.minutes ?? null,
        };
        matched.push(withDistance);
        onMatch?.(withDistance);
      }

      results.push(...matched);
      pageUrl = await getNextUrl(page);
      if (pageUrl) await delay(500 + Math.random() * 500);
    }

    return { results, totalSeen, pageNum };
  } finally {
    await browser.close();
  }
};

export const defaultCookiesPath = () => path.join(process.cwd(), 'cookies.json');
