import fs from 'fs';
import path from 'path';
import type { HistoryRun } from './types.js';

const dataDir = path.join(process.cwd(), 'integrations', 'whatsapp', 'data');
const historyPath = path.join(dataDir, 'history.json');

const ensureData = () => {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  if (!fs.existsSync(historyPath)) {
    fs.writeFileSync(historyPath, '{}', 'utf8');
  }
};

const readAll = (): Record<string, HistoryRun[]> => {
  ensureData();
  return JSON.parse(fs.readFileSync(historyPath, 'utf8')) as Record<string, HistoryRun[]>;
};

const writeAll = (data: Record<string, HistoryRun[]>) => {
  fs.writeFileSync(historyPath, JSON.stringify(data, null, 2), 'utf8');
};

export const appendHistory = (phone: string, run: HistoryRun, limit: number) => {
  const all = readAll();
  const existing = all[phone] ?? [];
  all[phone] = [run, ...existing].slice(0, limit);
  writeAll(all);
};

export const getHistory = (phone: string): HistoryRun[] => {
  const all = readAll();
  return all[phone] ?? [];
};
