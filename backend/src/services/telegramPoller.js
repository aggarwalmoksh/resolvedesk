import { LOCAL_DEMO, PUBLIC_BASE_URL } from '../config.js';
import { store } from '../db/store.js';
import { detectCategory } from './complaintService.js';
import { readBotToken } from './botSecrets.js';
import { wakeTelegramWorker } from './telegramWorker.js';

const POLL_INTERVAL_MS = 3000;
const TELEGRAM_TIMEOUT_MS = 8000;
const GREETING_ONLY = /^(?:hi+|hey+|hello+|hii+|hlo+|hloo+|helo+|namaste|good (?:morning|afternoon|evening))[\s!.,?👋]*$/iu;

export async function ingestTelegramUpdate(bot, body) {
  const { update_id: updateId, message } = body || {};
  if (!Number.isSafeInteger(updateId) || updateId < 0) {
    return { status: 'invalid' };
  }
  if (
    !message?.from ||
    !Number.isSafeInteger(message.from.id) ||
    !Number.isSafeInteger(message.chat?.id) ||
    !Number.isSafeInteger(message.message_id)
  ) {
    return { status: 'ignored' };
  }

  const source = message.text || message.caption;
  const photoAttached = Array.isArray(message.photo) && message.photo.length > 0;
  const cleanSource = typeof source === 'string' && source.trim() ? source.trim() : '';
  const text = [cleanSource || (photoAttached ? '' : '[Non-text message]'), photoAttached ? '[Photo attachment received]' : '']
    .filter(Boolean).join('\n');
  const command = message.entities?.some?.(entity => entity.type === 'bot_command' && entity.offset === 0);
  if (command || /^\/[a-z][\w]*(?:@[a-z\w]+)?(?:\s|$)/i.test(text) || GREETING_ONLY.test(text)) {
    return { status: 'ignored' };
  }

  const field = value => (typeof value === 'string' ? value.slice(0, 255) : null);
  await store.enqueueTelegramUpdate(bot, updateId, {
    user_id: message.from.id,
    chat_id: message.chat.id,
    message_id: message.message_id,
    username: field(message.from.username),
    first_name: field(message.from.first_name),
    last_name: field(message.from.last_name),
    phone: field(message.contact?.phone_number)?.slice(0, 32),
    text,
    category: detectCategory(text),
  });

  return { status: 'enqueued' };
}

function isLocalOrTunnelWebhook(url) {
  if (!url) return true;
  return /\b(?:localhost|127\.0\.0\.1)\b|ngrok/i.test(url);
}

async function telegramJson(token, method, params = {}) {
  const url = new URL(`https://api.telegram.org/bot${token}/${method}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS) });
  return res.json();
}

export function startTelegramPoller() {
  if (!LOCAL_DEMO || PUBLIC_BASE_URL || process.env.NODE_ENV === 'test') {
    return () => {};
  }

  let stopped = false;
  let running = false;
  let timer = null;
  const initialized = new Set();
  const skipped = new Set();
  const offsets = new Map();

  async function pollBot(bot) {
    if (stopped || bot.status !== 'active' || skipped.has(bot.id)) return;

    const org = await store.getOrgById(bot.org_id);
    if (!org) {
      skipped.add(bot.id);
      return;
    }

    let token;
    try {
      token = readBotToken(bot);
    } catch {
      skipped.add(bot.id);
      return;
    }
    if (!token || token.startsWith('test_')) {
      skipped.add(bot.id);
      return;
    }

    if (!initialized.has(bot.id)) {
      const info = await telegramJson(token, 'getWebhookInfo');
      if (!info?.ok) {
        if (info?.error_code === 401 || info?.error_code === 404) {
          skipped.add(bot.id);
        }
        return;
      }

      const webhookUrl = info.result?.url || '';
      if (!isLocalOrTunnelWebhook(webhookUrl)) {
        // Respect active external production webhooks on other hosts.
        skipped.add(bot.id);
        return;
      }

      if (webhookUrl) {
        const deleted = await telegramJson(token, 'deleteWebhook', { drop_pending_updates: false });
        if (!deleted?.ok) return;
      }
      initialized.add(bot.id);
    }

    const offset = offsets.get(bot.id);
    const updates = await telegramJson(token, 'getUpdates', {
      timeout: 0,
      limit: 25,
      allowed_updates: JSON.stringify(['message']),
      ...(offset !== undefined ? { offset } : {}),
    });

    if (!updates?.ok) {
      if (updates?.error_code === 409) {
        initialized.delete(bot.id);
      } else if (updates?.error_code === 401 || updates?.error_code === 404) {
        skipped.add(bot.id);
      }
      return;
    }

    const list = Array.isArray(updates.result) ? updates.result : [];
    if (!list.length) return;

    let maxUpdateId = offset !== undefined ? offset - 1 : -1;
    let enqueuedAny = false;
    for (const update of list) {
      if (Number.isSafeInteger(update?.update_id) && update.update_id > maxUpdateId) {
        maxUpdateId = update.update_id;
      }
      const outcome = await ingestTelegramUpdate(bot, update);
      if (outcome.status === 'enqueued') {
        enqueuedAny = true;
      }
    }

    if (maxUpdateId >= 0) {
      offsets.set(bot.id, maxUpdateId + 1);
    }
    if (enqueuedAny) {
      wakeTelegramWorker();
    }
  }

  async function tick() {
    if (stopped || running) return;
    running = true;
    try {
      const bots = Array.isArray(store.bots) ? [...store.bots] : [];
      for (const bot of bots) {
        if (stopped) break;
        try {
          await pollBot(bot);
        } catch {
          // Transient Telegram network error; retry on next poll tick.
        }
      }
    } finally {
      running = false;
      if (!stopped) {
        timer = setTimeout(tick, POLL_INTERVAL_MS);
        timer.unref();
      }
    }
  }

  timer = setTimeout(tick, 500);
  timer.unref();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
