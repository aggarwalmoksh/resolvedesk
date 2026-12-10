import express from 'express';
import { supabase } from '../db/supabase.js';
import { store } from '../db/store.js';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { requireRole } from '../middleware/rbacMiddleware.js';
import { indexPolicyVersion } from '../ai/policyIndexer.js';
const router = express.Router();
router.use(authMiddleware, requireRole(['owner']));
const table = 'workspace_policy_versions';

router.get('/', async (req, res, next) => {
  try {
    if (!supabase) {
      const data = await store.listPolicies(req.org.id);
      return res.json({ data });
    }
    const latest = new Map();
    let after;
    while (true) {
      let query = supabase.from('workspace_policy_heads').select('*').eq('org_id', req.org.id)
        .order('policy_id').order('version', { ascending: false }).limit(100);
      if (after) query = query.gt('policy_id', after);
      const { data, error } = await query;
      if (error) return res.status(503).json({ error: 'Could not load policies.' });
      if (!data.length) break;
      for (const row of data) {
        if (!latest.has(row.policy_id)) latest.set(row.policy_id, row);
      }
      // The newest revision comes first, even when the server caps this page.
      after = data.at(-1).policy_id;
    }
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

    if (!supabase) {
      const current = await store.getLatestPolicy(req.org.id, policy_id);
      if ((current?.version ?? 0) !== version) {
        if (current?.version === version + 1 && current.title === title.trim() &&
            current.body === body.trim() && current.audience === audience && current.status === status) {
          return res.json({ data: current });
        }
        return res.status(409).json({ error: 'A newer revision was saved.', current });
      }
      const saved = await store.savePolicy({
        org_id: req.org.id, policy_id, version, title, body, audience, status,
      });
      return res.status(201).json({ data: saved });
    }

    const readLatest = () => supabase
      .from('workspace_policy_heads')
      .select('*')
      .eq('org_id', req.org.id)
      .eq('policy_id', policy_id)
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle();
    function reconcile(row) {
      if (row?.version === version + 1 && row.title === title.trim() &&
          row.body === body.trim() && row.audience === audience && row.status === status)
        return res.json({ data: row });
      return res.status(409).json({ error: 'A newer revision was saved.', current: row });
    }
    const current = await readLatest();
    if (current.error)
      return res.status(503).json({ error: 'Could not load current version.' });
    if ((current.data?.version ?? 0) !== version)
      return reconcile(current.data);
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
    if (error?.code === '23505') {
      const latest = await readLatest();
      if (!latest.error) return reconcile(latest.data);
    }
    if (error)
      return res
        .status(503)
        .json({ error: 'Could not save this revision. Reload and retry.' });
    if (status === 'published') {
      void indexPolicyVersion(data).catch((err) => {
        console.warn('Policy vector indexing deferred:', err?.message || 'unknown');
      });
    }
    res.status(201).json({ data: {
      ...data,
      published_version: status === 'published' ? data.version : current.data?.published_version ?? null,
      published_audience: status === 'published' ? audience : current.data?.published_audience ?? null,
    } });
  } catch (error) {
    next(error);
  }
});
export default router;
