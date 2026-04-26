import fs from 'fs';
import path from 'path';
import { createLogger, format, transports } from 'winston';

const logsDir = path.join(process.cwd(), 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

export const whatsappLogger = createLogger({
  level: 'info',
  format: format.combine(
    format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    format.printf(({ timestamp, level, message, module = 'whatsapp' }) =>
      `[${timestamp}] [${level.toUpperCase()}] [${module}] ${message}`,
    ),
  ),
  transports: [
    new transports.File({ filename: path.join(logsDir, 'whatsapp-log.txt') }),
  ],
});
