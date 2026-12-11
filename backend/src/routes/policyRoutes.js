import express from 'express';
import { supabase } from '../db/supabase.js';
import { store } from '../db/store.js';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { requireRole } from '../middleware/rbacMiddleware.js';
import { indexPolicyVersion } from '../ai/policyIndexer.js';
import { splitPolicySections } from '../../../shared/policySections.js';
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
    const published = new Map();
    let offset = 0;
    while (true) {
      const { data, error } = await supabase.from(table).select('*').eq('org_id', req.org.id)
        .order('policy_id').order('version', { ascending: false }).range(offset, offset + 499);
      if (error) return res.status(503).json({ error: 'Could not load policies.' });
      if (!data.length) break;
      for (const row of data) {
        if (!latest.has(row.policy_id)) latest.set(row.policy_id, row);
        if (row.status === 'published' && !published.has(row.policy_id)) published.set(row.policy_id, row);
      }
      offset += data.length;
      if (data.length < 500) break;
    }
    res.json({ data: [...latest.values()].map(row => {
      const active = published.get(row.policy_id);
      return { ...row, published_version: active?.version ?? null, published_audience: active?.audience ?? null,
        published_section_access: active?.section_access ?? null };
    }) });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { policy_id, version, title, body, audience, section_access: requestedScopes, status } =
      req.body ?? {};
    const sections = typeof body === 'string' ? splitPolicySections(body) : [];
    const sectionAccess = Array.isArray(requestedScopes) ? requestedScopes : [];
    const validScopes = sectionAccess.length === sections.length && sectionAccess.every((scope, index) =>
      scope?.section_index === index && ['customer', 'staff'].includes(scope?.audience));
    const scopePayloadValid = requestedScopes == null || validScopes;
    const normalizedScopes = validScopes ? sectionAccess : sections.map(section => ({
      section_index: section.sectionIndex,
      audience: audience === 'customer' ? 'customer' : 'staff',
    }));
    const effectiveAudience = normalizedScopes.length && normalizedScopes.every(scope => scope.audience === 'customer')
      ? 'customer' : 'staff';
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
      !['staff', 'customer'].includes(audience) || sections.length > 1000 || !scopePayloadValid ||
      !['draft', 'published'].includes(status)
    )
      return res
        .status(400)
        .json({ error: 'Check the policy title, text, audience and version.' });

    if (!supabase) {
      const current = await store.getLatestPolicy(req.org.id, policy_id);
      if ((current?.version ?? 0) !== version) {
        if (current?.version === version + 1 && current.title === title.trim() &&
          current.body === body.trim() && current.audience === effectiveAudience && current.status === status &&
          JSON.stringify(current.section_access || []) === JSON.stringify(normalizedScopes)) {
          return res.json({ data: current });
        }
        return res.status(409).json({ error: 'A newer revision was saved.', current });
      }
      const saved = await store.savePolicy({
        org_id: req.org.id, policy_id, version, title, body, audience: effectiveAudience, section_access: normalizedScopes, status,
      });
      return res.status(201).json({ data: saved });
    }

    const readLatest = () => supabase
      .from(table)
      .select('*')
      .eq('org_id', req.org.id)
      .eq('policy_id', policy_id)
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle();
    async function reconcile(row) {
      if (row?.version === version + 1 && row.title === title.trim() &&
          row.body === body.trim() && row.audience === effectiveAudience && row.status === status &&
          JSON.stringify(row.section_access || []) === JSON.stringify(normalizedScopes)) {
        const { data: active } = await supabase.from(table).select('version,audience,section_access')
          .eq('org_id', req.org.id).eq('policy_id', policy_id).eq('status', 'published')
          .order('version', { ascending: false }).limit(1).maybeSingle();
        return res.json({ data: { ...row, published_version: active?.version ?? null,
          published_audience: active?.audience ?? null, published_section_access: active?.section_access ?? null } });
      }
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
        audience: effectiveAudience,
        section_access: normalizedScopes,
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
    const { data: activePublication } = await supabase.from(table).select('version,audience,section_access')
      .eq('org_id', req.org.id).eq('policy_id', policy_id).eq('status', 'published')
      .order('version', { ascending: false }).limit(1).maybeSingle();
    res.status(201).json({ data: {
      ...data,
      published_version: activePublication?.version ?? null,
      published_audience: activePublication?.audience ?? null,
      published_section_access: activePublication?.section_access ?? null,
    } });
  } catch (error) {
    next(error);
  }
});
export default router;
