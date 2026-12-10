import '../src/config.js';
import { supabase } from '../src/db/supabase.js';
import { reindexWorkspacePolicies } from '../src/ai/policyIndexer.js';

if (!supabase) {
  console.error('Supabase is not configured.');
  process.exit(1);
}

const orgArg = process.argv[2];
let orgIds = orgArg ? [orgArg] : [];

if (!orgIds.length) {
  const { data, error } = await supabase.from('organizations').select('id');
  if (error) {
    console.error('Could not list organizations:', error.message);
    process.exit(1);
  }
  orgIds = (data || []).map(row => row.id);
}

for (const orgId of orgIds) {
  const summary = await reindexWorkspacePolicies(orgId);
  if (summary.policiesIndexed > 0) {
    console.log(JSON.stringify({ orgId, ...summary }));
  }
}
