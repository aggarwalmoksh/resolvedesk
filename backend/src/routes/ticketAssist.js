import express from 'express';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { complaintAssigneeScope } from '../middleware/rbacMiddleware.js';
import { supabase } from '../db/supabase.js';
import { store } from '../db/store.js';
import { getAiFeatureFlags, isAiFeatureEnabled } from '../ai/featureFlags.js';

const router = express.Router();
router.use(authMiddleware);
const enabled = (req, key) => isAiFeatureEnabled(key, req.org.id);
router.post('/chat', async (req, res, next) => {
  try {
    const question = req.body?.question;
    if (typeof question !== 'string' || !question.trim() || question.length > 1000)
      return res.status(400).json({ error: 'Enter a question of up to 1,000 characters.' });
    const flags = await getAiFeatureFlags(req.org.id);
    if (!flags.chatbot_enabled) return res.status(403).json({ error: 'Workspace chat is turned off.' });
    const { answerWorkspaceQuestion } = await import('../ai/workspaceAssistant.js');
    const data = await answerWorkspaceQuestion({
      orgId: req.org.id, participant: complaintAssigneeScope(req.user), question,
      canViewAnalytics: req.user.role === 'owner' || req.user.permissions?.can_view_analytics === true,
    });
    res.json({ data });
  } catch (error) {
    next(error);
  }
});
router.get('/reviews/:id', async (req, res, next) => {
  try {
    if (!(await enabled(req, 'ticketAssist'))) return res.json({ data: null });
    const ticket = await store.getComplaintById(
      req.params.id,
      req.org.id,
      complaintAssigneeScope(req.user),
    );
    if (!ticket) return res.sendStatus(404);
    if (!supabase) {
      const review = await store.getCurrentRefundReview(req.org.id, ticket.id);
      return res.json({ data: review });
    }
    const { data, error } = await supabase
      .from('current_refund_review')
      .select('message_id,decision,customer_message,handoff')
      .eq('org_id', req.org.id)
      .eq('complaint_id', ticket.id)
      .maybeSingle();
    if (error) throw new Error('Could not load review.');
    if (data) {
      // Fetch evidence_revision from refund_reviews
      const { data: revData } = await supabase
        .from('refund_reviews')
        .select('evidence_revision')
        .eq('org_id', req.org.id)
        .eq('complaint_id', ticket.id)
        .eq('message_id', data.message_id)
        .maybeSingle();
      data.evidence_revision = revData?.evidence_revision ?? null;
    }
    res.json({ data });
  } catch (error) {
    next(error);
  }
});
// A receipt reveals only the caller's own previously recorded decision.
router.get('/reviews/:id/receipts/:messageId', async (req, res, next) => {
  try {
    if (!(await enabled(req, 'ticketAssist'))) return res.sendStatus(404);
    if (!supabase) {
      const receipt = await store.getRefundReceipt(req.org.id, req.params.id, req.params.messageId, req.user.id);
      return res.json({ data: receipt });
    }
    const { data, error } = await supabase.from('refund_reviews').select('decision')
      .eq('org_id', req.org.id).eq('complaint_id', req.params.id)
      .eq('message_id', req.params.messageId).eq('decided_by', req.user.id).maybeSingle();
    if (error) throw new Error('Could not confirm decision.');
    res.json({ data });
  } catch (error) {
    next(error);
  }
});
router.post('/reviews/:id', async (req, res, next) => {
  try {
    if (!(await enabled(req, 'ticketAssist'))) return res.sendStatus(404);
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(req.body?.messageId || '')) return res.sendStatus(400);
    const decision = req.body?.decision;
    const revision = req.body?.evidenceRevision;
    if (!['approve', 'decline'].includes(decision)) return res.sendStatus(400);
    if (typeof revision !== 'number' || revision < 0) return res.sendStatus(400);
    if (!supabase) {
      const ok = await store.decideRefundReview(req.org.id, req.params.id, req.user.id, req.body.messageId, decision, revision);
      if (!ok) return res.status(409).json({ error: 'This review is unavailable or already decided.' });
      return res.json({ data: { decision } });
    }
    const { data, error } = await supabase.rpc('decide_refund_review', {
      p_org: req.org.id,
      p_ticket: req.params.id,
      p_user: req.user.id,
      p_message: req.body.messageId,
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
