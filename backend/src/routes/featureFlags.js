import express from 'express';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { requirePermission } from '../middleware/rbacMiddleware.js';
import { supabase } from '../db/supabase.js';
import { getAiFeatureFlags, setAiFeatureFlags } from '../ai/featureFlags.js';

const router = express.Router();
router.use(authMiddleware);

// Get feature flags for current workspace
router.get('/', async (req, res, next) => {
  try {
    if (!req.org?.id) return res.status(400).json({ error: 'Workspace not found' });
    const flags = await getAiFeatureFlags(req.org.id);
    res.json({ data: flags });
  } catch (error) {
    next(error);
  }
});

// Update feature flags (admin only)
router.patch('/', requirePermission('can_manage_organization'), async (req, res, next) => {
  try {
    if (!req.org?.id) return res.status(400).json({ error: 'Workspace not found' });

    const { chatbot, ticketAssist, autoReply, autoReplyFrom } = req.body ?? {};

    const updates = {};
    if (typeof chatbot === 'boolean') updates.chatbot = chatbot;
    if (typeof ticketAssist === 'boolean') updates.ticketAssist = ticketAssist;
    if (typeof autoReply === 'boolean') updates.autoReply = autoReply;
    if (autoReplyFrom) updates.autoReplyFrom = autoReplyFrom;

    if (!Object.keys(updates).length) {
      return res.status(400).json({ error: 'No valid flags provided' });
    }

    await setAiFeatureFlags(req.org.id, updates);
    const flags = await getAiFeatureFlags(req.org.id);
    res.json({ data: flags });
  } catch (error) {
    next(error);
  }
});

export default router;