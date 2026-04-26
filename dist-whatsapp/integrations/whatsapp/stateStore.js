import fs from 'fs';
import path from 'path';
const dataDir = path.join(process.cwd(), 'integrations', 'whatsapp', 'data');
const settingsPath = path.join(dataDir, 'settings.json');
const defaultSettings = {
    query: 'laptop',
    category: 'elektronika',
    minPrice: null,
    maxPrice: null,
    range: null,
    location: 'Lublin',
    include: '',
    excluded: '',
};
const ensureData = () => {
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(settingsPath)) {
        fs.writeFileSync(settingsPath, '{}', 'utf8');
    }
};
const readAll = () => {
    ensureData();
    return JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
};
const writeAll = (data) => {
    fs.writeFileSync(settingsPath, JSON.stringify(data, null, 2), 'utf8');
};
const sessions = new Map();
export const getSession = (phone) => {
    const existing = sessions.get(phone);
    if (existing)
        return existing;
    const all = readAll();
    const settings = all[phone] ?? defaultSettings;
    const created = { phone, stage: 'main', settings };
    sessions.set(phone, created);
    return created;
};
export const saveSettings = (phone, settings) => {
    const all = readAll();
    all[phone] = settings;
    writeAll(all);
};
export const updateSession = (session) => {
    sessions.set(session.phone, session);
};
