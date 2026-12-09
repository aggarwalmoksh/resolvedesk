import express from 'express';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { complaintAssigneeScope } from '../middleware/rbacMiddleware.js';
import { supabase } from '../db/supabase.js';
import { store } from '../db/store.js';
import { isAiFeatureEnabled } from '../ai/featureFlags.js';
import { answerWorkspaceQuestion } from '../ai/workspaceAssistant.js';

const router = express.Router();
router.use(authMiddleware);
const enabled = (req, key) => isAiFeatureEnabled(key, req.org.id);
router.get('/features', (req, res) =>
  res.json({
    data: {
      chatbot: enabled(req, 'chatbot'),
      ticketAssist: enabled(req, 'ticketAssist'),
    },
  }),
);

router.post('/chat', async (req, res, next) => {
  try {
    if (!enabled(req, 'chatbot')) return res.sendStatus(404);
    const question = req.body?.question;
    if (
      typeof question !== 'string' ||
      !question.trim() ||
      question.length > 1000
    ) {
      return res
        .status(400)
        .json({ error: 'Enter a question up to 1,000 characters.' });
    }
    const result = await answerWorkspaceQuestion({
      orgId: req.org.id,
      participant: complaintAssigneeScope(req.user),
      question,
    });
    res.json({ data: result });
  } catch (error) {
    next(error);
  }
});

router.get('/reviews/:id', async (req, res, next) => {
  try {
    if (!enabled(req, 'ticketAssist')) return res.json({ data: null });
    const ticket = await store.getComplaintById(
      req.params.id,
      req.org.id,
      complaintAssigneeScope(req.user),
    );
    if (!ticket) return res.sendStatus(404);
    const { data, error } = await supabase
      .from('refund_reviews')
      .select('decision, revision')
      .eq('org_id', req.org.id)
      .eq('complaint_id', ticket.id)
      .eq('ready', true)
      .eq('refund', true)
      .maybeSingle();
    if (error) throw new Error('Could not load review.');
    res.json({ data });
  } catch (error) {
    next(error);
  }
});
router.post('/reviews/:id', async (req, res, next) => {
  try {
    if (!enabled(req, 'ticketAssist')) return res.sendStatus(404);
    const decision = req.body?.decision;
    const revision = req.body?.revision;
    if (!['approve', 'decline'].includes(decision)) return res.sendStatus(400);
    if (typeof revision !== 'number' || revision < 0) return res.sendStatus(400);
    const { data, error } = await supabase.rpc('decide_refund_review', {
      p_org: req.org.id,
      p_ticket: req.params.id,
      p_user: req.user.id,
      p_decision: decision,
      p_revision: revision,
    });
    if (error) throw new Error('Could not record decision.');
    if (!data)
      return res
        .status(409)
        .json({ error: 'This review is unavailable or already decided.' });
    res.json({ data: { decision } });
  } catch (error) {
    next(error);
  }
});
export default router;
