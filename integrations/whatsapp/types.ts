import type { Listing } from '../../src/scraperCore.js';

export interface UserSettings {
  query: string;
  category: string;
  minPrice: number | null;
  maxPrice: number | null;
  range: number | null;
  location: string;
  include: string;
  excluded: string;
}

export interface UserSession {
  phone: string;
  stage: 'main' | 'options' | 'set_query' | 'set_category' | 'set_min_price' | 'set_max_price' | 'set_range' | 'set_location' | 'set_include' | 'set_excluded' | 'history';
  settings: UserSettings;
}

export interface HistoryRun {
  id: string;
  startedAt: string;
  finishedAt: string;
  totalSeen: number;
  pageNum: number;
  options: UserSettings;
  matches: Listing[];
}

export interface BotState {
  sessions: Record<string, UserSession>;
  history: Record<string, HistoryRun[]>;
}

export interface IncomingMessage {
  from: string;
  text: string;
  messageId: string;
}
