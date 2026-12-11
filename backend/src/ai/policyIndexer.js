import { supabase } from '../db/supabase.js';
import { chunkPolicyDocument } from './chunking.js';
import { embedBatch, formatPgVector, getEmbeddingConfig, embedDocument } from './embeddings.js';

const workspaceIndexChecks = new Map();
const indexingVersions = new Map();
const INDEX_CHECK_TTL_MS = 5 * 60 * 1000;

/**
 * Chunk, embed, and persist vector + FTS index rows for a policy version.
 * Uses parent-child chunking: embed children only, store parents for context.
 */
export async function indexPolicyVersion(policyRow) {
  const key = `${policyRow?.org_id}:${policyRow?.policy_id}:${policyRow?.version}`;
  if (indexingVersions.has(key)) return indexingVersions.get(key);
  const job = indexPolicyVersionNow(policyRow);
  indexingVersions.set(key, job);
  try {
    return await job;
  } finally {
    if (indexingVersions.get(key) === job) indexingVersions.delete(key);
  }
}

async function indexPolicyVersionNow(policyRow) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const {
    org_id: orgId,
    policy_id: policyId,
    version,
    title,
    body,
    audience,
    section_access: sectionAccess = [],
    status,
  } = policyRow;

  // Use parent-child chunking
  const chunks = chunkPolicyDocument({
    title,
    body,
    parentChild: true,
    parentMaxTokens: 512,
    childMaxTokens: 128,
    childOverlapTokens: 20,
  });
  if (!chunks.length) return { chunkCount: 0, embeddedCount: 0, embeddingModel: null };

  const { model } = getEmbeddingConfig();

  // Separate parents and children
  const parents = chunks.filter(c => c.isParent);
  const children = chunks.filter(c => !c.isParent);

  // Embed children only (with BGE document prefix)
  let childVectors = null;
  try {
    const childTexts = children.map(chunk => chunk.embeddingText);
    childVectors = await embedBatch(childTexts, { type: 'document' });
  } catch (error) {
    console.warn(`Policy embedding deferred for ${policyId} v${version}:`, error.message);
  }

  // Parents get no embedding (null), children get vectors
  const parentRows = parents.map((chunk, idx) => ({
    org_id: orgId,
    policy_id: policyId,
    version,
    chunk_index: chunk.chunkIndex,
    section_index: chunk.sectionIndex,
    audience,
    status,
    title,
    section: chunk.section,
    heading_path: chunk.headingPath,
    content: chunk.content,
    embedding_text: chunk.embeddingText,
    content_hash: chunk.contentHash,
    token_estimate: chunk.tokenEstimate,
    embedding_model: model,
    embedding: null,
    is_parent: true,
    parent_chunk_id: null,
  }));

  const childRows = children.map((chunk, idx) => ({
    org_id: orgId,
    policy_id: policyId,
    version,
    chunk_index: chunk.chunkIndex,
    section_index: chunk.sectionIndex,
    audience,
    status,
    title,
    section: chunk.section,
    heading_path: chunk.headingPath,
    content: chunk.content,
    embedding_text: chunk.embeddingText,
    content_hash: chunk.contentHash,
    token_estimate: chunk.tokenEstimate,
    embedding_model: model,
    embedding: childVectors?.[idx] ? formatPgVector(childVectors[idx]) : null,
    is_parent: false,
    parent_chunk_id: chunk.parentChunkId,
  }));

  const rows = [...parentRows, ...childRows];

  const scopedRows = rows.map(row => ({
    ...row,
    audience: sectionAccess.find(scope => scope.section_index === row.section_index)?.audience || audience,
  }));

  const { error: deleteError } = await supabase
    .from('workspace_policy_chunks')
    .delete()
    .eq('org_id', orgId)
    .eq('policy_id', policyId)
    .eq('version', version);
  if (deleteError) throw new Error('Could not clear previous policy chunks.');

  const { error: insertError } = await supabase
    .from('workspace_policy_chunks')
    .insert(scopedRows);
  if (insertError) throw new Error(`Could not persist policy chunks: ${insertError.message}`);

  workspaceIndexChecks.delete(orgId);

  return {
    chunkCount: rows.length,
    embeddedCount: childVectors ? children.length : 0,
    embeddingModel: model,
    parentCount: parents.length,
    childCount: children.length,
  };
}

/**
 * Repair missing indexes for published policies on first use in a workspace.
 * This backfills policies that existed before RAG was enabled without requiring
 * workspace IDs to be added to deployment configuration.
 */
export async function ensurePublishedPoliciesIndexed(orgId) {
  if (!supabase || !orgId) return;
  const cached = workspaceIndexChecks.get(orgId);
  if (cached && Date.now() - cached.checkedAt < INDEX_CHECK_TTL_MS) return cached.promise;

  const promise = (async () => {
    const latestByPolicy = new Map();
    let offset = 0;
    while (true) {
      const { data, error } = await supabase.from('workspace_policy_versions')
        .select('*').eq('org_id', orgId).eq('status', 'published')
        .order('policy_id').order('version', { ascending: false }).range(offset, offset + 499);
      if (error) throw new Error('Could not load published policies for index repair.');
      for (const row of data || []) if (!latestByPolicy.has(row.policy_id)) latestByPolicy.set(row.policy_id, row);
      offset += data?.length || 0;
      if (!data?.length || data.length < 500) break;
    }
    if (!latestByPolicy.size) return;

    const indexedChildren = new Set();
    offset = 0;
    while (true) {
      const { data, error } = await supabase.from('workspace_policy_chunks')
        .select('policy_id,version,is_parent').eq('org_id', orgId)
        .eq('is_parent', false).range(offset, offset + 999);
      if (error) throw new Error('Could not check published policy indexes.');
      for (const row of data || []) indexedChildren.add(`${row.policy_id}:${row.version}`);
      offset += data?.length || 0;
      if (!data?.length || data.length < 1000) break;
    }

    for (const [policyId, policy] of latestByPolicy) {
      if (!indexedChildren.has(`${policyId}:${policy.version}`)) await indexPolicyVersion(policy);
    }
  })();

  workspaceIndexChecks.set(orgId, { checkedAt: Date.now(), promise });
  try {
    await promise;
    workspaceIndexChecks.set(orgId, { checkedAt: Date.now(), promise: Promise.resolve() });
  } catch (error) {
    workspaceIndexChecks.delete(orgId);
    throw error;
  }
}

/**
 * Re-chunk and re-embed the latest version of every policy in a workspace.
 */
export async function reindexWorkspacePolicies(orgId) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('workspace_policy_versions')
    .select('*')
    .eq('org_id', orgId)
    .order('version', { ascending: false });
  if (error) throw new Error('Could not load workspace policies for re-indexing.');

  const latestByPolicy = new Map();
  for (const row of data || []) {
    // Rebuild the active published revision, not a newer unpublished draft.
    if (row.status === 'published' && !latestByPolicy.has(row.policy_id)) latestByPolicy.set(row.policy_id, row);
  }

  let policiesIndexed = 0;
  let chunksIndexed = 0;
  let chunksEmbedded = 0;
  let parentCount = 0;
  let childCount = 0;

  for (const policy of latestByPolicy.values()) {
    const result = await indexPolicyVersion(policy);
    policiesIndexed++;
    chunksIndexed += result.chunkCount;
    chunksEmbedded += result.embeddedCount;
    parentCount += result.parentCount || 0;
    childCount += result.childCount || 0;
  }

  return {
    policiesIndexed,
    chunksIndexed,
    chunksEmbedded,
    parentCount,
    childCount,
    embeddingModel: getEmbeddingConfig().model,
  };
}
