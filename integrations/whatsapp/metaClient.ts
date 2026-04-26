import type { WhatsAppConfig } from './config.js';

export class MetaClient {
  private readonly endpoint: string;
  private readonly token: string;

  constructor(config: WhatsAppConfig) {
    this.endpoint = `https://graph.facebook.com/v20.0/${config.phoneNumberId}/messages`;
    this.token = config.accessToken;
  }

  private async send(payload: Record<string, unknown>, contextMessageId?: string) {
    await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        ...(contextMessageId ? { context: { message_id: contextMessageId } } : {}),
        ...payload,
      }),
    });
  }

  async sendText(to: string, text: string, contextMessageId?: string) {
    await this.send({
      to,
      type: 'text',
      text: { body: text },
    }, contextMessageId);
  }

  async sendMainButtons(to: string, contextMessageId?: string) {
    await this.send({
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        header: { type: 'text', text: 'OLX Scraper Assistant' },
        body: { text: 'Select an action to continue.' },
        footer: { text: 'Tip: send "menu" any time to reopen this panel.' },
        action: {
          buttons: [
            { type: 'reply', reply: { id: 'scrape', title: 'Start Scrape' } },
            { type: 'reply', reply: { id: 'options', title: 'Settings' } },
            { type: 'reply', reply: { id: 'history', title: 'History' } },
          ],
        },
      },
    }, contextMessageId);
  }

  async sendOptionsList(to: string, contextMessageId?: string) {
    await this.send({
      to,
      type: 'interactive',
      interactive: {
        type: 'list',
        header: { type: 'text', text: 'Settings' },
        body: { text: 'Choose what you want to update.' },
        footer: { text: 'Numeric fields accept values like 1500. Use "none" to clear.' },
        action: {
          button: 'Open Settings',
          sections: [
            {
              title: 'Search and filters',
              rows: [
                { id: 'set_query', title: 'Query', description: 'Search phrase, e.g. laptop' },
                { id: 'set_category', title: 'Category', description: 'OLX category slug/path' },
                { id: 'set_min_price', title: 'Min Price', description: 'Minimum listing price' },
                { id: 'set_max_price', title: 'Max Price', description: 'Maximum listing price' },
                { id: 'set_range', title: 'Range (km)', description: 'Maximum driving distance' },
                { id: 'set_location', title: 'Location', description: 'Home city or lat,lon' },
                { id: 'set_include', title: 'Include Keywords', description: 'Comma-separated must-have words' },
                { id: 'set_excluded', title: 'Excluded Keywords', description: 'Comma-separated blocked words' },
              ],
            },
            {
              title: 'Navigation',
              rows: [
                { id: 'nav_back_main', title: 'Back to Main Menu', description: 'Return to main actions panel' },
              ],
            },
          ],
        },
      },
    }, contextMessageId);
  }

  async sendInputActions(to: string, contextMessageId?: string) {
    await this.send({
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: 'Choose what you want to do next.' },
        action: {
          buttons: [
            { type: 'reply', reply: { id: 'nav_back_settings', title: 'Back' } },
            { type: 'reply', reply: { id: 'nav_back_main', title: 'Main Menu' } },
            { type: 'reply', reply: { id: 'nav_cancel_input', title: 'Cancel' } },
          ],
        },
      },
    }, contextMessageId);
  }
}
