import express from 'express';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { complaintAssigneeScope } from '../middleware/rbacMiddleware.js';
import { supabase } from '../db/supabase.js';
import { store } from '../db/store.js';
import { isAiFeatureEnabled } from '../ai/featureFlags.js';

const router = express.Router();
router.use(authMiddleware);
const enabled = (req, key) => isAiFeatureEnabled(key, req.org.id);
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
      .from('current_refund_review')
      .select('message_id,decision,customer_message,handoff')
      .eq('org_id', req.org.id)
      .eq('complaint_id', ticket.id)
      .maybeSingle();
    if (error) throw new Error('Could not load review.');
    res.json({ data });
  } catch (error) {
    next(error);
  }
});
// A receipt reveals only the caller's own previously recorded decision.
router.get('/reviews/:id/receipts/:messageId', async (req, res, next) => {
  try {
    if (!enabled(req, 'ticketAssist')) return res.sendStatus(404);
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
    if (!enabled(req, 'ticketAssist')) return res.sendStatus(404);
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(req.body?.messageId || '')) return res.sendStatus(400);
    const decision = req.body?.decision;
    if (!['approve', 'decline'].includes(decision)) return res.sendStatus(400);
    const { data, error } = await supabase.rpc('decide_refund_review', {
      p_org: req.org.id,
      p_ticket: req.params.id,
      p_user: req.user.id,
      p_message: req.body.messageId,
      p_decision: decision,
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
