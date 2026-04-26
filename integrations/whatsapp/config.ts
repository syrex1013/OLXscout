import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.join(process.cwd(), 'integrations', 'whatsapp', '.env') });
dotenv.config({ path: path.join(process.cwd(), '.env'), override: false });

export interface WhatsAppConfig {
  verifyToken: string;
  accessToken: string;
  phoneNumberId: string;
  appSecret: string;
  port: number;
  cookiesPath: string;
  historyLimit: number;
}

const requiredEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
};

export const loadConfig = (): WhatsAppConfig => {
  return {
    verifyToken: requiredEnv('WHATSAPP_VERIFY_TOKEN'),
    accessToken: requiredEnv('WHATSAPP_ACCESS_TOKEN'),
    phoneNumberId: requiredEnv('WHATSAPP_PHONE_NUMBER_ID'),
    appSecret: requiredEnv('WHATSAPP_APP_SECRET'),
    port: Number.parseInt(process.env.WHATSAPP_PORT ?? '3001', 10),
    cookiesPath: process.env.WHATSAPP_COOKIES_PATH ?? path.join(process.cwd(), 'cookies.json'),
    historyLimit: Number.parseInt(process.env.WHATSAPP_HISTORY_LIMIT ?? '10', 10),
  };
};
