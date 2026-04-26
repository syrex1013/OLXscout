import fs from 'fs';
import path from 'path';
import type { UserSession, UserSettings } from './types.js';

const dataDir = path.join(process.cwd(), 'integrations', 'whatsapp', 'data');
const settingsPath = path.join(dataDir, 'settings.json');

const defaultSettings: UserSettings = {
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

const readAll = (): Record<string, UserSettings> => {
  ensureData();
  return JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, UserSettings>;
};

const writeAll = (data: Record<string, UserSettings>) => {
  fs.writeFileSync(settingsPath, JSON.stringify(data, null, 2), 'utf8');
};

const sessions = new Map<string, UserSession>();

export const getSession = (phone: string): UserSession => {
  const existing = sessions.get(phone);
  if (existing) return existing;
  const all = readAll();
  const settings = all[phone] ?? defaultSettings;
  const created: UserSession = { phone, stage: 'main', settings };
  sessions.set(phone, created);
  return created;
};

export const saveSettings = (phone: string, settings: UserSettings) => {
  const all = readAll();
  all[phone] = settings;
  writeAll(all);
};

export const updateSession = (session: UserSession) => {
  sessions.set(session.phone, session);
};
