#!/usr/bin/env node

import { program } from 'commander';
import puppeteer, { Page, Browser } from 'puppeteer';
import chalk from 'chalk';
import Table from 'cli-table3';
import ora from 'ora';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createLogger, format, transports } from 'winston';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_MODULE = 'app';

let browserRef: Browser | null = null;
let isShuttingDown = false;

const cleanup = async () => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(chalk.yellow('\n\n⚠  Interrupted — cleaning up…'));
  if (browserRef) {
    try {
      await browserRef.close();
    } catch {}
  }
  statsSpinner?.stop();
  process.exit(130);
};

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

const logsDir = path.join(process.cwd(), 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// ── Types ────────────────────────────────────────────────────────────────────

interface Coordinates {
  lat: number;
  lon: number;
}

interface Listing {
  title: string;
  priceRaw: string;
  price: number | null;
  location: string;
  url: string | null;
  dist?: number | null;
  duration?: number | null;
  distStr?: string;
  durationStr?: string;
}

interface ScrapeOptions {
  url: string | null;
  query: string | null;
  cookiesPath: string;
  minPrice: number | null;
  maxPrice: number | null;
  maxRange: number | null;
  home: string;
  keywords: string;
  excluded: string;
  csvFlag: boolean;
  updateStats: () => void;
}

interface CliOptions {
  query?: string;
  url?: string;
  minPrice: number | null;
  maxPrice: number | null;
  price: number | null;
  range: number | null;
  location: string;
  keywords: string;
  include: string;
  excluded: string;
  cookies: string;
  csv: boolean;
  fullText: boolean;
}

// ── CSV helper ───────────────────────────────────────────────────────────────

const csvPath = path.join(process.cwd(), 'results.csv');
const writtenUrls = new Set<string>();

const initCsv = () => {
  fs.writeFileSync(csvPath, '\ufeffTitle,Price,Location,Distance (km),Travel Time,URL\n');
};

const appendCsv = (row: Listing) => {
  if (row.url && writtenUrls.has(row.url)) return;
  if (row.url) writtenUrls.add(row.url);

  const escape = (val: any) => {
    if (val == null) return '';
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const line = [
    escape(row.title),
    escape(row.priceRaw),
    escape(row.location),
    escape(row.dist),
    escape(row.duration),
    escape(row.url)
  ].join(',');
  fs.appendFileSync(csvPath, line + '\n');
};

const isDuplicate = (url: string | null) => {
  if (!url) return false;
  if (writtenUrls.has(url)) return true;
  if (fs.existsSync(csvPath)) {
    const content = fs.readFileSync(csvPath, 'utf8');
    if (content.includes(url)) return true;
  }
  return false;
};

const logger = createLogger({
  level: 'info',
  format: format.combine(
    format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    format.printf(({ timestamp, level, message, module = LOG_MODULE }) =>
      `[${timestamp}] [${level.toUpperCase()}] [${module}] ${message}`
    )
  ),
  transports: [
    new transports.File({ filename: path.join(logsDir, 'olx-scraper-log.txt') }),
  ],
});

// ── Geo helpers ───────────────────────────────────────────────────────────────

const geoCache: Record<string, Coordinates | null> = {};
const routeCache: Record<string, { km: number | null; minutes: number | null } | null> = {};
const listingGeoCache: Record<string, Coordinates | null> = {};

const geocode = async (place: string): Promise<Coordinates | null> => {
  const key = place.toLowerCase();
  if (geoCache[key] !== undefined) return geoCache[key];
  await delay(1200);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(place + ', Poland')}&format=json&limit=1`,
      { headers: { 'Accept-Language': 'pl', 'User-Agent': 'olx-cli-scraper/1.0' } }
    );
    const data = await res.json();
    const coords = data[0] ? { lat: +data[0].lat, lon: +data[0].lon } : null;
    geoCache[key] = coords;
    return coords;
  } catch {
    geoCache[key] = null;
    return null;
  }
};

const geocodeHome = async (location: string): Promise<Coordinates | null> => {
  // Try "lat,lon" format first
  const latlon = location.match(/^(-?\d+\.?\d*),(-?\d+\.?\d*)$/);
  if (latlon) return { lat: +latlon[1], lon: +latlon[2] };
  return geocode(location);
};

const drivingDistanceKm = async (a: Coordinates, b: Coordinates) => {
  const key = `${a.lat.toFixed(5)},${a.lon.toFixed(5)}->${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
  if (routeCache[key] !== undefined) return routeCache[key];

  await delay(500);
  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`;
    const res = await fetch(url, { headers: { 'User-Agent': 'olx-cli-scraper/1.0' } });
    if (!res.ok) {
      routeCache[key] = null;
      return null;
    }
    const data = await res.json();
    const meters = data?.routes?.[0]?.distance;
    const seconds = data?.routes?.[0]?.duration;
    const km = Number.isFinite(meters) ? +(meters / 1000).toFixed(1) : null;
    const minutes = Number.isFinite(seconds) ? Math.round(seconds / 60) : null;
    routeCache[key] = { km, minutes };
    return { km, minutes };
  } catch {
    routeCache[key] = null;
    return null;
  }
};

const fetchListingCoords = async (url: string | null): Promise<Coordinates | null> => {
  if (!url) return null;
  if (listingGeoCache[url] !== undefined) return listingGeoCache[url];

  await delay(300);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) {
      logger.warn(`Listing details fetch failed for ${url} (status ${res.status})`, { module: 'geo' });
      listingGeoCache[url] = null;
      return null;
    }
    const html = await res.text();
    const stateMatch = html.match(/window\.__PRERENDERED_STATE__=\s*"((?:\\.|[^"\\])*)";/s);
    if (!stateMatch?.[1]) {
      listingGeoCache[url] = null;
      return null;
    }

    const stateStr = JSON.parse(`"${stateMatch[1]}"`);
    const state = JSON.parse(stateStr);
    const map = state?.ad?.ad?.map;
    if (!map || !Number.isFinite(map.lat) || !Number.isFinite(map.lon)) {
      listingGeoCache[url] = null;
      return null;
    }

    const coords = { lat: map.lat, lon: map.lon };
    listingGeoCache[url] = coords;
    return coords;
  } catch (err: any) {
    logger.warn(`Could not parse listing coords for ${url}: ${err.message}`, { module: 'geo' });
    listingGeoCache[url] = null;
    return null;
  }
};

// ── Parsing helpers ───────────────────────────────────────────────────────────

const delay = (ms: number) => new Promise(r => setTimeout(r, ms));

const wrapText = (value: string, chunkSize: number) => {
  if (!value || chunkSize <= 0 || value.length <= chunkSize) return value;
  const parts: string[] = [];
  for (let i = 0; i < value.length; i += chunkSize) {
    parts.push(value.slice(i, i + chunkSize));
  }
  return parts.join('\n');
};

const parseItems = async (page: Page): Promise<Listing[]> => {
  return await page.evaluate(() => {
    const cards: any[] = [];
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

    document.querySelectorAll('[data-cy="l-card"]').forEach(card => {
      const titleEl = card.querySelector('[data-cy="ad-card-title"] h4');
      const title = titleEl ? titleEl.textContent?.trim() || '' : '';
      const priceEl = card.querySelector('[data-testid="ad-price"]');
      const priceRaw = priceEl ? priceEl.textContent?.replace(/do negocjacji/g, '').trim() || '' : '';
      const locationEl = card.querySelector('[data-testid="location-date"]');
      const location = locationEl ? locationEl.textContent?.split('-')[0].trim() || '' : '';
      const urlEl = card.querySelector('a[href*="/d/oferta/"]') as HTMLAnchorElement;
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

// ── Scraper core ──────────────────────────────────────────────────────────────

const scrape = async ({ url, query, cookiesPath, minPrice, maxPrice, maxRange, home, keywords, excluded, csvFlag, updateStats }: ScrapeOptions) => {
  const urlToScrape = url || (query ? `https://www.olx.pl/elektronika/q-${encodeURIComponent(query)}/` : null);
  
  if (!urlToScrape) {
    throw new Error('You must provide either a --url or a --query parameter.');
  }

  logger.info(`Scrape started for URL ${urlToScrape}`, { module: 'scrape' });

  if (csvFlag) {
    initCsv();
    console.log(chalk.dim(`   CSV: ${csvPath}`));
  }
  
  // Load cookies
  let cookies: any[] = [];
  if (fs.existsSync(cookiesPath)) {
    try {
      cookies = JSON.parse(fs.readFileSync(cookiesPath, 'utf8'));
    } catch (e: any) {
      console.error(chalk.red(`✖  Could not parse cookies file: ${e.message}`));
      process.exit(1);
    }
  } else {
    console.warn(chalk.yellow(`⚠  cookies.json not found at ${cookiesPath} — proceeding without auth`));
  }

  // Geocode home location
  console.log(chalk.dim(`   Geocoding home location "${home}"…`));
  const homeCoords = await geocodeHome(home);
  if (!homeCoords) {
    console.error(chalk.red(`✖  Could not geocode home location: "${home}"`));
    process.exit(1);
  }
  console.log(chalk.dim(`   Home: ${home} → ${homeCoords.lat.toFixed(4)}, ${homeCoords.lon.toFixed(4)}`));
  logger.info(`Home geocoded to ${homeCoords.lat.toFixed(4)}, ${homeCoords.lon.toFixed(4)}`, { module: 'geo' });

  // Launch Puppeteer
  console.log(chalk.dim('   Launching browser…'));
  browserRef = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  const browser = browserRef;
  const page = await browser.newPage();
  await page.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
  );

  // Inject cookies
  if (cookies.length) {
    await page.setCookie(...cookies.map(c => ({
      name: c.name, value: c.value, domain: c.domain || '.olx.pl',
      path: c.path || '/', httpOnly: !!c.httpOnly, secure: !!c.secure,
      ...(c.expirationDate ? { expires: c.expirationDate } : {}),
    })));
  }

  const results: Listing[] = [];
  let pageUrl: string | null = urlToScrape;
  let pageNum = 0;
  let totalSeen = 0;

  const keywordList = keywords ? keywords.split(',').map(k => k.trim().toLowerCase()).filter(Boolean) : [];
  const excludedList = excluded ? excluded.split(',').map(k => k.trim().toLowerCase()).filter(Boolean) : [];

  while (pageUrl) {
    pageNum++;
    statsPage = pageNum;

    await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('[data-cy="l-card"]', { timeout: 10000 }).catch(() => {});

    logger.info(`Page ${pageNum} URL: ${pageUrl}`, { module: 'scrape' });

    const items = await parseItems(page);
    if (!items.length) {
      console.log(chalk.dim(`   Page ${pageNum}: no listings found — stopping`));
      logger.info(`Page ${pageNum} has no listings - stopping`, { module: 'scrape' });
      break;
    }
    totalSeen += items.length;
    updateStats();
    logger.info(`Page ${pageNum} parsed ${items.length} listings from ${pageUrl}`, { module: 'scrape' });

    const processItem = async (item: Listing): Promise<Listing | null> => {
      logger.info(`Listing: "${item.title}" | URL: ${item.url} | Price: ${item.priceRaw} | Location: ${item.location}`, { module: 'scrape' });

      const titleLower = item.title.toLowerCase();

      if (excludedList.length) {
        if (excludedList.some(ex => titleLower.includes(ex))) {
          logger.info(`Filtered by excluded word: "${item.title}"`, { module: 'filter' });
          return null;
        }
      }

      if (keywordList.length) {
        if (!keywordList.some(k => titleLower.includes(k))) {
          logger.info(`Filtered by keyword: "${item.title}"`, { module: 'filter' });
          return null;
        }
      }

      if (minPrice !== null && (item.price === null || item.price < minPrice)) {
        logger.info(`Filtered by min price: "${item.title}" (price: ${item.price}, min: ${minPrice})`, { module: 'filter' });
        return null;
      }
      if (maxPrice !== null && (item.price === null || item.price > maxPrice)) {
        logger.info(`Filtered by max price: "${item.title}" (price: ${item.price}, max: ${maxPrice})`, { module: 'filter' });
        return null;
      }

      const listingCoords = item.url ? await fetchListingCoords(item.url) : null;
      const coords = listingCoords ?? (item.location ? await geocode(item.location) : null);
      const dist = coords && homeCoords ? await drivingDistanceKm(homeCoords, coords) : null;
      if (maxRange !== null && (dist === null || dist.km === null || dist.km > maxRange)) {
        logger.info(`Filtered by distance: "${item.title}" (dist: ${dist?.km}, max: ${maxRange})`, { module: 'filter' });
        return null;
      }

      if (csvFlag && isDuplicate(item.url)) {
        logger.info(`Skipped duplicate: "${item.url}"`, { module: 'filter' });
        return null;
      }

      logger.info(`MATCH: "${item.title}" | Price: ${item.priceRaw} | Distance: ${dist?.km}km | Duration: ${dist?.minutes}min | URL: ${item.url}`, { module: 'match' });

      const distStr = dist?.km != null ? `${dist.km} km` : 'unknown';
      const durationStr = dist?.minutes != null ? `${dist.minutes} min` : '';

      console.log(
        chalk.green('✔ ') +
        chalk.bold(item.title) + '\n' +
        chalk.cyan(`  ${item.priceRaw}`) +
        chalk.yellow(`  📍 ${item.location || '—'}`) +
        chalk.magenta(`  📏 ${distStr}`) +
        chalk.blue(`  ⏱ ${durationStr}`) + '\n' +
        chalk.dim(`  ${item.url}`)
      );

      if (csvFlag) {
        appendCsv({ ...item, dist: dist?.km ?? null, duration: dist?.minutes ?? null });
        logger.info(`CSV written: ${item.url}`, { module: 'csv' });
      }

      return { ...item, dist: dist?.km ?? null, duration: dist?.minutes ?? null, distStr, durationStr };
    };

    const processed = await Promise.all(items.map(item => processItem(item)));
    const matched = processed.filter((r): r is Listing => r !== null);
    results.push(...matched);
    statsMatched = results.length;
    updateStats();

    pageUrl = await getNextUrl(page);
    if (pageUrl) await delay(500 + Math.random() * 500);
  }

  await browser.close();
  logger.info(`Scrape finished: ${results.length} matches from ${totalSeen} listings`, { module: 'scrape' });
  return { results, totalSeen, pageNum };
};

// ── CLI definition ────────────────────────────────────────────────────────────

program
  .name('olx-scraper')
  .description('Scrape OLX.pl listings with price, distance and location filters')
  .version('1.0.0')
  .option('-q, --query <text>',
    'Search query (used if --url is not provided)')
  .option('-u, --url <url>',
    'Exact OLX search URL to scrape (overrides --query)')
  .option('--min-price <number>',
    'Minimum price in PLN (inclusive)', (v) => +v, null)
  .option('--max-price <number>',
    'Maximum price in PLN (inclusive)', (v) => +v, null)
  .option('-p, --price <number>',
    'Maximum price in PLN (alias for --max-price)', (v) => +v, null)
  .option('-r, --range <km>',
    'Maximum distance from home in km', (v) => +v, null)
  .option('-l, --location <city|lat,lon>',
    'Home location (city name or "lat,lon")', 'Lublin')
  .option('-k, --keywords <words>',
    'Keywords that must appear in listing title (comma-separated)', '')
  .option('-i, --include <words>',
    'Keywords that must appear in listing title (alias for --keywords, comma-separated)', '')
  .option('-e, --excluded <words>',
    'Keywords that MUST NOT appear in listing title (comma-separated)', '')
  .option('-c, --cookies <path>',
    'Path to cookies.json file', path.join(process.cwd(), 'cookies.json'))
  .option('--csv',
    'Save results to CSV file live', false)
  .option('--full-text',
    'Show full title and location in summary table (no truncation)', false)
  .addHelpText('after', `
Examples:
  $ olx-scraper --query "laptop" --min-price 1000 --max-price 2000 --range 50 --location "Lublin"
  $ olx-scraper -q "Serwer" -p 1500 -r 100 -e "uszkodzony,parts"
  $ olx-scraper -u "https://www.olx.pl/elektronika/q-laptop/" -p 300
  $ olx-scraper -q "serwer" --full-text
  `);

program.parse();
const opts = program.opts() as CliOptions;

const effectiveMaxPrice = opts.maxPrice !== null ? opts.maxPrice : (opts.price !== null ? opts.price : null);

if (effectiveMaxPrice !== null && (!Number.isFinite(effectiveMaxPrice) || effectiveMaxPrice < 0)) {
  console.error(chalk.red('✖  --max-price (or --price) must be a positive number'));
  process.exit(1);
}
if (opts.minPrice !== null && (!Number.isFinite(opts.minPrice) || opts.minPrice < 0)) {
  console.error(chalk.red('✖  --min-price must be a positive number'));
  process.exit(1);
}
if (opts.range !== null && (!Number.isFinite(opts.range) || opts.range <= 0)) {
  console.error(chalk.red('✖  --range must be a positive number'));
  process.exit(1);
}

if (!opts.url && !opts.query) {
  console.error(chalk.red('✖  You must provide either --query or --url'));
  program.help();
  process.exit(1);
}

// ── Run ───────────────────────────────────────────────────────────────────────

const startTime = Date.now();
let statsSeen = 0;
let statsMatched = 0;
let statsPage = 0;

const statsSpinner = ora({
  text: 'Starting…',
  color: 'cyan',
});
const updateStats = () => {
  const elapsed = Math.floor((Date.now() - startTime) / 1000);
  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;
  statsSpinner.text = `page ${statsPage} | ${statsSeen} seen | ${statsMatched} matched | ⏱ ${timeStr}`;
};
statsSpinner.start();
logger.info('Application started', { module: 'app' });

console.log('\n' + chalk.bold.blue('OLX Scraper') + chalk.dim(' — filters:') +
  (opts.query ? chalk.white(` query = ${opts.query}`) : '') +
  (opts.minPrice !== null ? chalk.cyan(` min price >= ${opts.minPrice} zł`) : '') +
  (effectiveMaxPrice !== null ? chalk.cyan(` max price <= ${effectiveMaxPrice} zł`) : '') +
  (opts.range !== null ? chalk.magenta(` range < ${opts.range} km`) : '') +
  (opts.keywords || opts.include ? chalk.green(` keywords: ${opts.keywords || opts.include}`) : '') +
  (opts.excluded ? chalk.red(` excluded: ${opts.excluded}`) : '') +
  chalk.yellow(` home = ${opts.location}`) + '\n');

try {
const { results, totalSeen, pageNum } = await scrape({
    url: opts.url || null,
    query: opts.query || null,
    cookiesPath: opts.cookies,
    minPrice: opts.minPrice,
    maxPrice: effectiveMaxPrice,
    maxRange: opts.range,
    home: opts.location,
    keywords: opts.keywords || opts.include || '',
    excluded: opts.excluded,
    csvFlag: opts.csv,
    updateStats,
  });

  statsSpinner.succeed(`Done — scanned ${totalSeen} listings over ${pageNum} page(s)`);

  if (!results.length) {
    console.log(chalk.yellow('\nNo listings matched your filters.'));
    process.exit(0);
  }

  // Summary table
  console.log('\n' + chalk.bold(`Matched ${results.length} listing(s):\n`));
  const terminalWidth = Math.max(process.stdout.columns || 120, 80);
  const fixedColumnsWidth = 32 + 12 + 18 + 12 + 10;
  const tablePaddingAndBorders = 19;
  const urlColWidth = Math.max(40, terminalWidth - fixedColumnsWidth - tablePaddingAndBorders);

  const table = new Table({
    head: [
      chalk.bold.cyan('Name'),
      chalk.bold.cyan('Price'),
      chalk.bold.cyan('Location'),
      chalk.bold.cyan('Distance'),
      chalk.bold.cyan('Time'),
      chalk.bold.cyan('URL'),
    ],
    colWidths: [32, 12, 18, 12, 10, urlColWidth],
    wordWrap: true,
    style: { head: [], border: ['gray'] },
  });

  results
    .sort((a, b) => (a.dist ?? Infinity) - (b.dist ?? Infinity))
    .forEach(r => {
      const nameText = opts.fullText ? r.title : (r.title.length > 30 ? `${r.title.slice(0, 28)}...` : r.title);
      const locationText = opts.fullText ? (r.location || '-') : ((r.location || '-').length > 16 ? `${(r.location || '-').slice(0, 14)}...` : (r.location || '-'));

      table.push([
        chalk.white(nameText),
        chalk.green(r.priceRaw || '-'),
        chalk.yellow(locationText),
        chalk.magenta(r.distStr || '-'),
        chalk.blue(r.durationStr || '-'),
        chalk.underline.cyan(wrapText(r.url || '-', Math.max(10, urlColWidth - 2))),
      ]);
    });

  console.log(table.toString());
  console.log('');
  logger.info('Application finished successfully', { module: 'app' });
} catch (err: any) {
  statsSpinner.fail('Scraper crashed');
  logger.error(`Unhandled error: ${err.stack || err.message}`, { module: 'app' });
  console.error(chalk.red(err.message));
  process.exit(1);
}
