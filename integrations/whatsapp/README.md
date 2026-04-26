# WhatsApp Integration

This integration adds a Meta WhatsApp Cloud API bot with a polished interactive menu flow:

- `Start Scrape` - runs OLX scraping with current user settings
- `Settings` - updates query, category, min/max price, range, location, include/excluded keywords
- `History` - shows recent runs and matched listing details
- `/stop` - cancels an active scraping session safely

## Files

- `integrations/whatsapp/server.ts` - webhook server
- `integrations/whatsapp/menu.ts` - bot menu routing and scrape control
- `integrations/whatsapp/metaClient.ts` - Meta send API wrapper
- `integrations/whatsapp/stateStore.ts` - user settings persistence
- `integrations/whatsapp/historyStore.ts` - history persistence
- `integrations/whatsapp/data/settings.json` - generated runtime settings
- `integrations/whatsapp/data/history.json` - generated runtime history
- `logs/whatsapp-log.txt` - integration logs

## Environment Variables

Copy template:

```bash
cp integrations/whatsapp/.env.example integrations/whatsapp/.env
```

Required:

- `WHATSAPP_VERIFY_TOKEN`
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_APP_SECRET`

Optional:

- `WHATSAPP_PORT` (default `3001`)
- `WHATSAPP_COOKIES_PATH` (default `./cookies.json`)
- `WHATSAPP_HISTORY_LIMIT` (default `10`)

## How To Get Each Required Value

1. Create/prepare a Meta app:
   - Go to [Meta for Developers](https://developers.facebook.com/).
   - Create an app (Business type) and add the **WhatsApp** product.

2. Get `WHATSAPP_PHONE_NUMBER_ID`:
   - Open your app -> **WhatsApp** -> **API Setup**.
   - Copy the **Phone number ID** field.

3. Get `WHATSAPP_ACCESS_TOKEN`:
   - In **API Setup**, use the temporary token for quick testing.
   - For production, create a **system user token** in Meta Business Manager with WhatsApp permissions.
   - Use that token as `WHATSAPP_ACCESS_TOKEN`.

4. Get `WHATSAPP_APP_SECRET`:
   - In your app dashboard, open **App Settings** -> **Basic**.
   - Reveal/copy **App Secret**.

5. Set `WHATSAPP_VERIFY_TOKEN`:
   - This is your own random secret string (you invent it).
   - Example: generated from password manager or `openssl rand -hex 32`.
   - Put same value in `.env` and in Meta webhook verification form.

6. Configure webhook callback:
   - Public URL must be reachable by Meta: `https://<your-domain>/webhook`.
   - In WhatsApp -> **Configuration/Webhooks**, set:
     - Callback URL: `https://<your-domain>/webhook`
     - Verify token: your `WHATSAPP_VERIFY_TOKEN`
   - Subscribe to `messages`.

7. Fill `.env` and run:
   - `npm run build:whatsapp`
   - `npm run start:whatsapp`

## Build and Run

```bash
npm install
npm run build:whatsapp
npm run start:whatsapp
```

## One-Command Automation

Bootstrap (install + build everything):

```bash
npm run bootstrap:whatsapp
```

Production runner (auto-install, auto-build, auto-start webhook + cloudflared):

```bash
npm run prod:whatsapp
```

What `prod:whatsapp` does:
- installs dependencies
- builds app and WhatsApp integration
- starts WhatsApp webhook server
- starts cloudflared tunnel

## Static Cloudflare URL (Production)

For a stable webhook URL, use a named tunnel.

Option A (recommended): token-based named tunnel

```bash
cloudflared tunnel create olxscout-whatsapp
cloudflared tunnel route dns olxscout-whatsapp whatsapp.olxscout.your-domain.com
cloudflared tunnel token olxscout-whatsapp
```

Set token in environment:

```bash
export CLOUDFLARED_TUNNEL_TOKEN='<token-from-command>'
```

Then run:

```bash
npm run prod:whatsapp
```

Option B: config file named tunnel

1. Copy:

```bash
cp integrations/whatsapp/cloudflared/config.yml.example integrations/whatsapp/cloudflared/config.yml
```

2. Fill `tunnel`, `credentials-file`, and `hostname`.
3. Run `npm run prod:whatsapp`.

If no token/config is provided, script falls back to temporary `trycloudflare.com` URL (not static).

## Production Checklist

- Use long-lived Meta system user token (not temporary API setup token).
- Use static named Cloudflare tunnel URL for webhook callback.
- Keep `integrations/whatsapp/.env` out of git (already ignored).
- Keep cloudflared config with secrets out of git (already ignored).
- Monitor `logs/whatsapp-log.txt`.
- Configure process manager (systemd/pm2) if you want auto-restart on host reboot.

## Webhook Setup (Meta)

1. In Meta Developers, configure webhook callback URL:
   - `https://<your-domain>/webhook`
2. Set verify token to match `WHATSAPP_VERIFY_TOKEN`.
3. Subscribe to WhatsApp `messages` webhook field.
4. Send a WhatsApp message to the bot number:
   - `menu` (opens main panel)
   - choose `Start Scrape`, `Settings`, or `History`
   - `/stop` cancels active scrape

## Menu Flow

- Main: `Start Scrape | Settings | History`
- Settings: pick an item and send a new value in your next message
- History: returns numbered recent runs
- Run details: send `details <run_number>` (example: `details 1`)
- Commands:
  - `menu` / `start` / `help` -> open main panel
  - `back` / `home` -> navigate between settings and main menu
  - `details <n>` -> show detailed matches for run `n`
  - `/stop` -> stop active scraping session

## Notes

- Bot keeps one active scrape per phone number.
- Settings and history are persisted in `integrations/whatsapp/data`.
- Secrets are not logged.
- WhatsApp Cloud API does not support deleting previously sent bot messages in chat; this integration uses context-aware replies and compact panels to keep chat clean.
