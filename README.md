# OLX Scraper

CLI scraper for `olx.pl` built with TypeScript + Puppeteer.

It scans listing cards, applies local filters, calculates driving distance from your home location, and prints matched results in a terminal table.

## What This Project Does

- Scrapes OLX listing pages from:
  - `--query` (auto builds `https://www.olx.pl/elektronika/q-.../`)
  - or an explicit `--url` (takes priority over query)
- Parses title, price, location, and listing URL
- Filters by:
  - min / max price
  - max distance in km
  - include keywords
  - exclude keywords
- Enriches results with:
  - route distance (km)
  - route duration (min)
- Outputs:
  - live terminal matches
  - summary table sorted by distance
  - optional `results.csv`
  - logs in `logs/olx-scraper-log.txt`

## Tech Stack

- Node.js (ESM)
- TypeScript
- Puppeteer
- Commander
- Ora
- Chalk
- cli-table3
- Winston

## Requirements

- Node.js `>=18.0.0`
- npm

## Install & Run

Install dependencies and compile:

```bash
npm install
npm run build
```

Run from local build:

```bash
npm start -- --query "laptop"
```

Install globally (optional):

```bash
npm install -g .
olx-scraper --query "laptop"
```

## CLI Options (Exact)

- `-q, --query <text>` Search query (used if `--url` is not provided)
- `-u, --url <url>` Exact OLX URL to scrape (overrides query)
- `--min-price <number>` Minimum price in PLN (inclusive)
- `--max-price <number>` Maximum price in PLN (inclusive)
- `-p, --price <number>` Alias for `--max-price`
- `-r, --range <km>` Maximum distance from home in km
- `-l, --location <city|lat,lon>` Home location, default: `Lublin`
- `-k, --keywords <words>` Comma-separated required title keywords
- `-i, --include <words>` Alias for `--keywords`
- `-e, --excluded <words>` Comma-separated excluded title keywords
- `-c, --cookies <path>` Path to cookies file, default: `./cookies.json`
- `--csv` Save results live to CSV
- `--full-text` Disable truncation in summary table

## Examples

```bash
olx-scraper --query "laptop" --min-price 1000 --max-price 2000 --range 50 --location "Lublin"
olx-scraper -q "Serwer" -p 1500 -r 100 -e "uszkodzony,parts"
olx-scraper -u "https://www.olx.pl/elektronika/q-laptop/" -p 300
olx-scraper -q "serwer" --full-text
```

## Cookies (`cookies.json`)

`cookies.json` is optional. If missing, the scraper continues without auth cookies.

To create it:

1. Sign in to [https://www.olx.pl](https://www.olx.pl).
2. Open DevTools (`F12`) -> `Application` -> `Storage` -> `Cookies` -> `https://www.olx.pl`.
3. Export/copy cookies into a JSON array and save as `cookies.json` in the project root.
4. Use `cookies.example.json` as the format reference.

Run with explicit cookies path:

```bash
olx-scraper --query "serwer" --cookies ./cookies.json
```

## Generated Files

- `dist/index.js` (after `npm run build`)
- `results.csv` (when `--csv` is enabled)
- `logs/olx-scraper-log.txt` (runtime logging)

## Exit/Runtime Notes

- Requires either `--query` or `--url`
- `--url` always overrides `--query`
- Handles `SIGINT` / `SIGTERM` and closes browser cleanly
- Exits with error for invalid numeric args (`--min-price`, `--max-price`, `--price`, `--range`)

## License

MIT. See `LICENSE.md`.
