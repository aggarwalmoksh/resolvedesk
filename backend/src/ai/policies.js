import { supabase } from '../db/supabase.js';
import { store } from '../db/store.js';

import { hybridEnabled, hybridSearch } from './policyRetrieval.js';
import { splitPolicySections } from '../../../shared/policySections.js';

async function searchScopedVersions({ orgId, audience, query }) {
  const latest = new Map();
  let offset = 0;
  while (true) {
    const { data, error } = await supabase.from('workspace_policy_versions')
      .select('policy_id,version,title,body,audience,section_access,status')
      .eq('org_id', orgId).eq('status', 'published')
      .order('policy_id').order('version', { ascending: false }).range(offset, offset + 499);
    if (error) throw new Error('Policy search unavailable.');
    for (const row of data || []) if (!latest.has(row.policy_id)) latest.set(row.policy_id, row);
    offset += data?.length || 0;
    if (!data?.length || data.length < 500) break;
  }

  const terms = [...new Set(String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length > 1))];
  const matches = [];
  for (const policy of latest.values()) {
    const scopes = policy.section_access || [];
    const hasInternalSection = scopes.some(scope => scope.audience === 'staff') || policy.audience === 'staff';
    for (const section of splitPolicySections(policy.body)) {
      const scope = scopes.find(item => item.section_index === section.sectionIndex)?.audience || policy.audience;
      if (audience === 'customer' && scope !== 'customer') continue;
      const text = `${policy.title} ${section.headingPath || ''} ${section.content}`.toLowerCase();
      const score = terms.reduce((total, term) => total + (text.includes(term) ? (term.length > 4 ? 2 : 1) : 0), 0);
      if (!score) continue;
      matches.push({
        policyId: policy.policy_id,
        title: audience === 'customer' && hasInternalSection ? section.headingPath || 'Customer policy section' : policy.title,
        version: policy.version,
        section: section.headingPath || `Section ${section.sectionIndex + 1}`,
        sectionIndex: section.sectionIndex,
        excerpt: section.content, score,
      });
    }
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, 5);
}

export async function searchPublishedPolicies({ orgId, audience, query }) {
  if (!supabase) return store.searchPolicies({ orgId, audience, query });
  if (hybridEnabled(orgId)) {
    const scoped = await searchScopedVersions({ orgId, audience, query });
    let ranked = [];
    try {
      ranked = await hybridSearch({ orgId, audience, query });
    } catch (error) {
      console.warn('[AI] Hybrid policy search unavailable; using scoped policy results.', error?.code || error?.name || 'unknown');
      return scoped;
    }
    const merged = [...ranked, ...scoped];
    return merged.filter((row, index) => merged.findIndex(candidate =>
      candidate.policyId === row.policyId && candidate.version === row.version && candidate.section === row.section && candidate.excerpt === row.excerpt,
    ) === index).slice(0, 5);
  }
  return searchScopedVersions({ orgId, audience, query });
}
