import crypto from 'crypto';
import express, { type Request } from 'express';
import { loadConfig } from './config.js';
import { whatsappLogger } from './logger.js';
import { handleMessage } from './menu.js';
import { MetaClient } from './metaClient.js';
import type { IncomingMessage } from './types.js';

const config = loadConfig();
const client = new MetaClient(config);
const app = express();

app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
    },
  }),
);

const isValidSignature = (req: Request & { rawBody?: Buffer }) => {
  const signature = req.header('x-hub-signature-256');
  if (!signature || !req.rawBody) return false;
  const expected = `sha256=${crypto
    .createHmac('sha256', config.appSecret)
    .update(req.rawBody)
    .digest('hex')}`;
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
};

const extractMessage = (body: any): IncomingMessage | null => {
  const message = body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  if (!message) return null;
  const from = String(message.from ?? '');
  if (!from) return null;

  const interactiveId = message?.interactive?.button_reply?.id
    ?? message?.interactive?.list_reply?.id
    ?? '';
  const text = String(message?.text?.body ?? interactiveId).trim();
  if (!text) return null;
  return { from, text, messageId: String(message?.id ?? '') };
};

app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === config.verifyToken) {
    res.status(200).send(challenge);
    return;
  }
  res.status(403).send('Forbidden');
});

app.post('/webhook', async (req: Request & { rawBody?: Buffer }, res) => {
  if (!isValidSignature(req)) {
    whatsappLogger.warn('Invalid webhook signature', { module: 'webhook' });
    res.status(401).send('Invalid signature');
    return;
  }

  const incoming = extractMessage(req.body);
  if (!incoming) {
    res.status(200).send('ok');
    return;
  }

  try {
    await handleMessage(client, incoming, config);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    whatsappLogger.error(`Message handling error: ${message}`, { module: 'webhook' });
  }

  res.status(200).send('ok');
});

app.listen(config.port, () => {
  whatsappLogger.info(`WhatsApp webhook listening on port ${config.port}`, { module: 'webhook' });
});
