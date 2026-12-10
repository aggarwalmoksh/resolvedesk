import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { store } from '../db/store.js';
import { ingestTelegramUpdate } from '../services/telegramPoller.js';
import { wakeTelegramWorker } from '../services/telegramWorker.js';
import { BOT_TOKEN, SECRET_TOKEN } from '../config.js';

const router = express.Router();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

router.get('/webhook', (req, res) => res.json({ status: 'ok' }));

router.post(['/webhook/:botId', '/webhook'], async (req, res) => {
  const supplied = req.get('X-Telegram-Bot-Api-Secret-Token');
  if (!supplied || (req.params.botId && !uuid.test(req.params.botId))) return res.sendStatus(401);

  try {
    const bot = req.params.botId
      ? await store.getWebhookBot(req.params.botId)
      : BOT_TOKEN && await store.getBotByToken(BOT_TOKEN);
    const expected = req.params.botId ? bot?.secret_token : SECRET_TOKEN || bot?.secret_token;
    if (!bot || !expected || !timingSafeEqual(digest(supplied), digest(expected))) return res.sendStatus(401);
    if (bot.status !== 'active') return res.sendStatus(200);

    const outcome = await ingestTelegramUpdate(bot, req.body);
    if (outcome.status === 'invalid') return res.sendStatus(400);
    res.sendStatus(200);
    if (outcome.status === 'enqueued') {
      wakeTelegramWorker();
    }
  } catch (error) {
    console.error('Could not persist Telegram update.', error.code || error.name);
    res.sendStatus(503);
  }
});

export default router;
