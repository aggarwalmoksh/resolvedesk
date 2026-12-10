import { supabase } from '../db/supabase.js';
import { store } from '../db/store.js';

const featureColumns = {
  chatbot: 'chatbot_enabled',
  ticketAssist: 'ticket_assist_enabled',
  autoReply: 'auto_reply_enabled',
};

const cache = new Map();
const CACHE_TTL = 60_000; // 1 minute
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Check if an AI feature is enabled for a workspace.
 * Reads from ai_feature_flags table with 1-minute cache.
 * Falls back to env var for backward compatibility during migration.
 * Cache only applies to database results (stable), not env fallbacks (variable).
 */
export async function isAiFeatureEnabled(feature, workspaceId, env = process.env) {
  if (!workspaceId || !Object.hasOwn(featureColumns, feature)) {
    return false;
  }

  const column = featureColumns[feature];
  const key = `${workspaceId}:${feature}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.value;

  // Unconfigured DB uses in-memory feature flags or env fallback for tests.
  if (!supabase) {
    if (!UUID_RE.test(String(workspaceId))) {
      return envFallback(feature, workspaceId, env);
    }
    const flags = await store.getAiFeatureFlags(workspaceId);
    return flags?.[column] !== false;
  }
  if (!UUID_RE.test(String(workspaceId))) {
    return envFallback(feature, workspaceId, env);
  }

  try {
    // Primary: database-driven flags (cache this - stable)
    const { data, error } = await supabase
      .from('ai_feature_flags')
      .select(column)
      .eq('org_id', workspaceId)
      .maybeSingle();

    if (!error && data) {
      const enabled = data[column] === true;
      cache.set(key, { value: enabled, ts: Date.now() });
      return enabled;
    }

    if (!error && !data) {
      const envVar = feature === 'chatbot' ? 'AI_CHATBOT_ENABLED'
        : feature === 'ticketAssist' ? 'AI_TICKET_ASSIST_ENABLED'
        : 'AI_AUTO_REPLY_ENABLED';
      if (env[envVar] !== 'false') {
        return true;
      }
      return envFallback(feature, workspaceId, env);
    }

    // Fallback: env var (for migration period) - NO CACHE (env can vary)
    return envFallback(feature, workspaceId, env);
  } catch {
    // On any error, fall back to env vars (no cache)
    return envFallback(feature, workspaceId, env);
  }
}

function envFallback(feature, workspaceId, env) {
  const envVar = feature === 'chatbot' ? 'AI_CHATBOT_ENABLED'
    : feature === 'ticketAssist' ? 'AI_TICKET_ASSIST_ENABLED'
    : 'AI_AUTO_REPLY_ENABLED';
  return env[envVar] === 'true' &&
    (env.AI_ENABLED_WORKSPACE_IDS || '').split(',').some(id => id.trim() === workspaceId);
}

/**
 * Set AI feature flags for an organization.
 * Invalidates cache immediately.
 */
export async function setAiFeatureFlags(orgId, flags) {
  if (!supabase) {
    await store.setAiFeatureFlags(orgId, flags);
    ['chatbot', 'ticketAssist', 'autoReply'].forEach(f =>
      cache.delete(`${orgId}:${f}`)
    );
    return;
  }
  const changes = { updated_at: new Date().toISOString() };
  for (const [key, column] of Object.entries(featureColumns)) {
    if (typeof flags[key] === 'boolean') changes[column] = flags[key];
  }
  if (Object.hasOwn(flags, 'autoReplyFrom')) {
    changes.auto_reply_from = flags.autoReplyFrom;
  } else if (flags.autoReply === true) {
    const { data: existing } = await supabase
      .from('ai_feature_flags')
      .select('auto_reply_from')
      .eq('org_id', orgId)
      .maybeSingle();
    if (!existing?.auto_reply_from) {
      changes.auto_reply_from = new Date().toISOString();
    }
  }
  // Seed first-time settings with the same defaults owners see before their first edit.
  const { error: insertError } = await supabase.from('ai_feature_flags').upsert({
    org_id: orgId, chatbot_enabled: true, ticket_assist_enabled: true, auto_reply_enabled: true, ...changes,
  }, { onConflict: 'org_id', ignoreDuplicates: true });
  if (insertError) throw insertError;
  const { error } = await supabase.from('ai_feature_flags').update(changes).eq('org_id', orgId);
  if (error) throw error;

  // Invalidate cache
  ['chatbot', 'ticketAssist', 'autoReply'].forEach(f =>
    cache.delete(`${orgId}:${f}`)
  );
}

/**
 * List workspace IDs eligible for background ticket assist polling.
 * Automatically includes any workspace with published policy docs (plus env allowlist),
 * while honoring explicit ticket_assist_enabled = false opt-outs in ai_feature_flags.
 */
export async function listTicketAssistOrgIds(env = process.env) {
  const ids = new Set(
    (env.AI_ENABLED_WORKSPACE_IDS || '')
      .split(',')
      .map(id => id.trim())
      .filter(id => UUID_RE.test(id))
  );
  if (!supabase) return [...ids];
  try {
    const [{ data: policyOrgs }, { data: flagRows, error: flagError }] = await Promise.all([
      supabase
        .from('workspace_policy_heads')
        .select('org_id')
        .not('published_version', 'is', null),
      supabase
        .from('ai_feature_flags')
        .select('org_id, ticket_assist_enabled'),
    ]);
    for (const row of policyOrgs || []) {
      if (row.org_id) ids.add(row.org_id);
    }
    if (!flagError) {
      for (const row of flagRows || []) {
        if (row.ticket_assist_enabled === true) ids.add(row.org_id);
        else if (row.ticket_assist_enabled === false) ids.delete(row.org_id);
      }
    }
  } catch {
    // Keep env allowlist if DB query fails transiently.
  }
  return [...ids];
}

/**
 * Get all feature flags for an organization.
 * DEFAULTS TO ENABLED (opt-out model).
 * Returns defaults if table doesn't exist (e.g., migration not run).
 */
export async function getAiFeatureFlags(orgId) {
  const defaults = {
    chatbot_enabled: true,
    ticket_assist_enabled: true,
    auto_reply_enabled: true,
    auto_reply_from: null,
  };
  if (!supabase) return store.getAiFeatureFlags(orgId);
  const { data, error } = await supabase
    .from('ai_feature_flags')
    .select('chatbot_enabled, ticket_assist_enabled, auto_reply_enabled, auto_reply_from')
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) return defaults;
    throw new Error('Could not read workspace feature settings.');
  }
  return data ?? defaults;
}

/**
 * Clear cache for a workspace (call after direct DB updates).
 */
export function invalidateAiFeatureCache(orgId) {
  ['chatbot', 'ticketAssist', 'autoReply'].forEach(f =>
    cache.delete(`${orgId}:${f}`)
  );
}

/**
 * Clear all feature flag cache (for testing).
 */
export function clearAiFeatureCache() {
  cache.clear();
}