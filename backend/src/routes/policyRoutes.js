import express from 'express';
import { supabase } from '../db/supabase.js';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { requireRole } from '../middleware/rbacMiddleware.js';
const router = express.Router();
router.use(authMiddleware, requireRole(['owner']));
const table = 'workspace_policy_versions';

router.get('/', async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .eq('org_id', req.org.id)
      .order('version', { ascending: false });
    if (error)
      return res.status(503).json({ error: 'Could not load policies.' });
    const latest = new Map();
    for (const row of data)
      if (!latest.has(row.policy_id)) latest.set(row.policy_id, row);
    res.json({ data: [...latest.values()] });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { policy_id, version, title, body, audience, status } =
      req.body ?? {};
    if (
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(policy_id) ||
      !Number.isSafeInteger(version) ||
      version < 0 ||
      version >= 2147483647 ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 160 ||
      typeof body !== 'string' ||
      !body.trim() ||
      body.length > 16000 ||
      !['staff', 'customer'].includes(audience) ||
      !['draft', 'published'].includes(status)
    )
      return res
        .status(400)
        .json({ error: 'Check the policy title, text, audience and version.' });
    const current = await supabase
      .from(table)
      .select('version')
      .eq('org_id', req.org.id)
      .eq('policy_id', policy_id)
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (current.error)
      return res.status(503).json({ error: 'Could not load current version.' });
    if ((current.data?.version ?? 0) !== version)
      return res
        .status(409)
        .json({ error: 'Policy changed. Reload before editing.' });
    const { data, error } = await supabase
      .from(table)
      .insert({
        org_id: req.org.id,
        policy_id,
        version: version + 1,
        title: title.trim(),
        body: body.trim(),
        audience,
        status,
      })
      .select()
      .single();
    if (error)
      return res
        .status(error.code === '23505' ? 409 : 503)
        .json({ error: 'Could not save this revision. Reload and retry.' });
    res.status(201).json({ data });
  } catch (error) {
    next(error);
  }
});
export default router;
