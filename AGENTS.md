## Learned User Preferences
- Prefers dynamic behavior over hardcoded values (for example category paths or city-specific logic).
- Prefers free/public services for routing and geocoding instead of paid APIs.
- Expects distance and range behavior to reflect real car-route distance, not straight-line distance.
- Prefers CLI progress output that appends readable status lines instead of overwriting terminal text.
- Prefers the progress display to include page context alongside seen and matched counters.
- Prefers category UX where options are clean, numbered, and selectable by numeric `--category` value.
- Expects filter behavior to be strict and accurate, especially price filtering with localized number formats.
- Prefers brief task-result updates with follow-up verification when changes are made.

## Learned Workspace Facts
- This workspace is a Node.js and TypeScript CLI scraper project for OLX (`olxScraper`).
- Core scraper and CLI behavior is implemented in `src/index.ts`.
- Project behavior is validated through `npm run build`.
- The CLI output focuses on filtered listing summaries and progress/status reporting in terminal.
- The project includes operational logging under `logs/` and can export listing results to CSV.
