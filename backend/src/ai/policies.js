import { supabase } from '../db/supabase.js';
import { store } from '../db/store.js';

import { hybridEnabled, hybridSearch } from './policyRetrieval.js';

export async function searchPublishedPolicies({ orgId, audience, query }) {
  if (!supabase) return store.searchPolicies({ orgId, audience, query });
  if (hybridEnabled(orgId)) return hybridSearch({orgId, audience, query});
  const { data, error } = await supabase.rpc('search_workspace_policies', {
    p_org: orgId,
    p_audience: audience,
    p_query: query,
  });
  if (error) throw new Error('Policy search unavailable.');
  return data;
}
