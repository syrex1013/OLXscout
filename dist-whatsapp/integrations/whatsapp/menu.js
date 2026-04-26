import { randomUUID } from 'crypto';
import { scrapeOlx } from '../../src/scraperCore.js';
import { appendHistory, getHistory } from './historyStore.js';
import { whatsappLogger } from './logger.js';
import { getSession, saveSettings, updateSession } from './stateStore.js';
const activeRuns = new Map();
const normalizeText = (text) => text.trim().toLowerCase();
const parseNumberOrNull = (raw) => {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === 'none' || trimmed === 'null' || trimmed === '-')
        return null;
    const value = Number.parseFloat(trimmed);
    if (!Number.isFinite(value))
        return null;
    return value;
};
const parsePositiveNumberOrNull = (raw) => {
    const parsed = parseNumberOrNull(raw);
    if (parsed === null)
        return null;
    if (parsed <= 0)
        return undefined;
    return parsed;
};
const labelForStage = (stage) => {
    switch (stage) {
        case 'set_query':
            return 'query';
        case 'set_category':
            return 'category';
        case 'set_min_price':
            return 'minimum price';
        case 'set_max_price':
            return 'maximum price';
        case 'set_range':
            return 'range (km)';
        case 'set_location':
            return 'location';
        case 'set_include':
            return 'include keywords';
        case 'set_excluded':
            return 'excluded keywords';
        default:
            return 'value';
    }
};
const formatSettings = (phone) => {
    const s = getSession(phone).settings;
    return [
        'Current settings:',
        `- Query: ${s.query}`,
        `- Category: ${s.category}`,
        `- Min Price: ${s.minPrice ?? '-'}`,
        `- Max Price: ${s.maxPrice ?? '-'}`,
        `- Range (km): ${s.range ?? '-'}`,
        `- Location: ${s.location}`,
        `- Include Keywords: ${s.include || '-'}`,
        `- Excluded Keywords: ${s.excluded || '-'}`,
    ].join('\n');
};
const formatPanel = (title, lines) => {
    return [`${title}`, '----------------', ...lines].join('\n');
};
const formatMatch = (index, title, priceRaw, location, dist, duration, url) => {
    return [
        `Match ${index}`,
        title,
        `Price: ${priceRaw}`,
        `Location: ${location || '-'}`,
        `Distance: ${dist ?? '-'} km`,
        `Travel Time: ${duration ?? '-'} min`,
        `${url ?? ''}`,
    ].join('\n');
};
const parseDetailsIndex = (text) => {
    const match = /^details\s+(\d+)$/i.exec(text.trim());
    if (!match)
        return null;
    const idx = Number.parseInt(match[1], 10);
    return Number.isFinite(idx) && idx > 0 ? idx : null;
};
const isBackCommand = (text) => text === 'back' || text === 'nav_back_settings';
const isMainCommand = (text) => text === 'home' || text === 'main' || text === 'nav_back_main';
const startScrape = async (client, phone, config) => {
    if (activeRuns.has(phone)) {
        await client.sendText(phone, 'A scrape is already running. Send /stop to stop the current session.');
        return;
    }
    const session = getSession(phone);
    const controller = new AbortController();
    activeRuns.set(phone, controller);
    await client.sendText(phone, 'Scrape started. I will send live updates. Send /stop any time to cancel.');
    whatsappLogger.info(`Scrape started for ${phone}`, { module: 'whatsapp' });
    const runId = randomUUID();
    const matches = [];
    const startedAt = new Date().toISOString();
    try {
        const result = await scrapeOlx({
            url: null,
            query: session.settings.query,
            category: session.settings.category,
            cookiesPath: config.cookiesPath,
            minPrice: session.settings.minPrice,
            maxPrice: session.settings.maxPrice,
            maxRange: session.settings.range,
            home: session.settings.location,
            keywords: session.settings.include,
            excluded: session.settings.excluded,
            signal: controller.signal,
            onStatus: async (message) => {
                await client.sendText(phone, `Status Update: ${message}`);
            },
            onMatch: async (item) => {
                matches.push(item);
                await client.sendText(phone, formatMatch(matches.length, item.title, item.priceRaw, item.location, item.dist ?? null, item.duration ?? null, item.url));
            },
        });
        appendHistory(phone, {
            id: runId,
            startedAt,
            finishedAt: new Date().toISOString(),
            totalSeen: result.totalSeen,
            pageNum: result.pageNum,
            options: session.settings,
            matches,
        }, config.historyLimit);
        await client.sendText(phone, `Scrape complete. Scanned ${result.totalSeen} listings across ${result.pageNum} page(s). Matches: ${matches.length}.`);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message === 'SCRAPE_ABORTED') {
            await client.sendText(phone, 'Scrape stopped successfully.');
        }
        else {
            whatsappLogger.error(`Scrape failed for ${phone}: ${message}`, { module: 'whatsapp' });
            await client.sendText(phone, `Scrape failed: ${message}\nSend "menu" to continue.`);
        }
    }
    finally {
        activeRuns.delete(phone);
    }
};
const stopScrape = async (client, phone, contextMessageId) => {
    const running = activeRuns.get(phone);
    if (!running) {
        await client.sendText(phone, 'No active scrape session is running.', contextMessageId);
        return;
    }
    running.abort();
    await client.sendText(phone, 'Stopping scrape. Please wait...', contextMessageId);
};
export const handleMessage = async (client, message, config) => {
    const text = normalizeText(message.text);
    const session = getSession(message.from);
    const contextMessageId = message.messageId || undefined;
    if (text === '/stop') {
        await stopScrape(client, message.from, contextMessageId);
        return;
    }
    const detailsIndex = parseDetailsIndex(message.text);
    if (detailsIndex !== null) {
        const history = getHistory(message.from);
        const run = history[detailsIndex - 1];
        if (!run) {
            await client.sendText(message.from, `Run ${detailsIndex} was not found. Send "history" first.`, contextMessageId);
            return;
        }
        if (run.matches.length === 0) {
            await client.sendText(message.from, `Run ${detailsIndex} has no matches.`, contextMessageId);
            return;
        }
        await client.sendText(message.from, formatPanel(`Run ${detailsIndex} Details`, [
            `ID: ${run.id}`,
            `Started: ${run.startedAt}`,
            `Matches: ${run.matches.length}`,
        ]), contextMessageId);
        for (const [i, match] of run.matches.slice(0, 20).entries()) {
            await client.sendText(message.from, formatMatch(i + 1, match.title, match.priceRaw, match.location, match.dist ?? null, match.duration ?? null, match.url));
        }
        if (run.matches.length > 20) {
            await client.sendText(message.from, `Showing first 20 of ${run.matches.length} matches for this run.`);
        }
        return;
    }
    if (isMainCommand(text)) {
        session.stage = 'main';
        updateSession(session);
        await client.sendMainButtons(message.from, contextMessageId);
        return;
    }
    if (isBackCommand(text) || text === 'options' || text === 'nav_cancel_input') {
        session.stage = 'options';
        updateSession(session);
        await client.sendText(message.from, formatSettings(message.from), contextMessageId);
        await client.sendOptionsList(message.from, contextMessageId);
        return;
    }
    if (session.stage.startsWith('set_')) {
        const s = session.settings;
        const rawValue = message.text.trim();
        let validationError = null;
        switch (session.stage) {
            case 'set_query':
                if (!rawValue)
                    validationError = 'Query cannot be empty.';
                else
                    s.query = rawValue;
                break;
            case 'set_category':
                if (!rawValue)
                    validationError = 'Category cannot be empty.';
                else
                    s.category = rawValue;
                break;
            case 'set_min_price':
                s.minPrice = parsePositiveNumberOrNull(rawValue) ?? null;
                if (parsePositiveNumberOrNull(rawValue) === undefined) {
                    validationError = 'Minimum price must be a positive number or "none".';
                }
                break;
            case 'set_max_price':
                s.maxPrice = parsePositiveNumberOrNull(rawValue) ?? null;
                if (parsePositiveNumberOrNull(rawValue) === undefined) {
                    validationError = 'Maximum price must be a positive number or "none".';
                }
                break;
            case 'set_range':
                s.range = parsePositiveNumberOrNull(rawValue) ?? null;
                if (parsePositiveNumberOrNull(rawValue) === undefined) {
                    validationError = 'Range must be a positive number or "none".';
                }
                break;
            case 'set_location':
                if (!rawValue)
                    validationError = 'Location cannot be empty.';
                else
                    s.location = rawValue;
                break;
            case 'set_include':
                s.include = rawValue.toLowerCase() === 'none' ? '' : rawValue;
                break;
            case 'set_excluded':
                s.excluded = rawValue.toLowerCase() === 'none' ? '' : rawValue;
                break;
            default:
                await client.sendText(message.from, 'Unsupported option stage. Send "options" again.');
                return;
        }
        if (!validationError && s.minPrice !== null && s.maxPrice !== null && s.minPrice > s.maxPrice) {
            validationError = 'Minimum price cannot be greater than maximum price.';
        }
        if (validationError) {
            await client.sendText(message.from, `${validationError}\nSend a valid value, or tap Back/Main Menu.`, contextMessageId);
            await client.sendInputActions(message.from, contextMessageId);
            return;
        }
        session.stage = 'options';
        updateSession(session);
        saveSettings(message.from, session.settings);
        await client.sendText(message.from, `Saved successfully.\n\n${formatSettings(message.from)}`, contextMessageId);
        await client.sendOptionsList(message.from, contextMessageId);
        return;
    }
    if (text === 'menu' || text === 'start' || text === 'help') {
        session.stage = 'main';
        updateSession(session);
        await client.sendMainButtons(message.from, contextMessageId);
        return;
    }
    if (text === 'scrape') {
        await startScrape(client, message.from, config);
        return;
    }
    if (text === 'history') {
        const history = getHistory(message.from);
        if (history.length === 0) {
            await client.sendText(message.from, 'No history yet. Start a scrape to generate results.', contextMessageId);
            return;
        }
        const preview = history.slice(0, 5);
        await client.sendText(message.from, formatPanel('Recent Runs', ['Showing last 5 runs.']), contextMessageId);
        for (const [i, run] of preview.entries()) {
            await client.sendText(message.from, `Run ${i + 1}\nStarted: ${run.startedAt}\nSeen: ${run.totalSeen}\nPages: ${run.pageNum}\nMatches: ${run.matches.length}`);
        }
        await client.sendText(message.from, 'To inspect a specific run, send: details <run_number>\nExample: details 1\nSend "menu" to return to the main panel.');
        return;
    }
    if (text.startsWith('set_')) {
        session.stage = text;
        updateSession(session);
        await client.sendText(message.from, `Update ${labelForStage(text)}\nSend a new value now.\nUse "none" to clear fields.`, contextMessageId);
        await client.sendInputActions(message.from, contextMessageId);
        return;
    }
    await client.sendText(message.from, 'Command not recognized.\nSend "menu" to open actions, "history" for runs, "details <n>" for run details, or "/stop" to cancel active scraping.');
};
