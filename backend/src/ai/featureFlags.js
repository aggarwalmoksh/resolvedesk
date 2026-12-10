import { supabase } from '../db/supabase.js';

const featureColumns = {
  chatbot: 'chatbot_enabled',
  ticketAssist: 'ticket_assist_enabled',
  autoReply: 'auto_reply_enabled',
};

const cache = new Map();
const CACHE_TTL = 60_000; // 1 minute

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
  if (cached && Date.now() - cached.ts < 60_000) return cached.value;

  // If supabase not configured, fall back to env vars immediately (no cache)
  if (!supabase) {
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
  const { error } = await supabase
    .from('ai_feature_flags')
    .upsert({
      org_id: orgId,
      chatbot_enabled: flags.chatbot ?? false,
      ticket_assist_enabled: flags.ticketAssist ?? false,
      auto_reply_enabled: flags.autoReply ?? false,
      auto_reply_from: flags.autoReplyFrom ?? null,
      updated_at: new Date().toISOString(),
    });
  if (error) throw error;

  // Invalidate cache
  ['chatbot', 'ticketAssist', 'autoReply'].forEach(f =>
    cache.delete(`${orgId}:${f}`)
  );
}

/**
 * Get all feature flags for an organization.
 * DEFAULTS TO ENABLED for chatbot & ticketAssist (opt-out model).
 * Returns defaults if table doesn't exist (e.g., migration not run).
 */
export async function getAiFeatureFlags(orgId) {
  if (!supabase) {
    return {
      chatbot_enabled: true,      // DEFAULT ON
      ticket_assist_enabled: true, // DEFAULT ON
      auto_reply_enabled: false,   // DEFAULT OFF (opt-in)
      auto_reply_from: null,
    };
  }
  try {
    const { data, error } = await supabase
      .from('ai_feature_flags')
      .select('chatbot_enabled, ticket_assist_enabled, auto_reply_enabled, auto_reply_from')
      .eq('org_id', orgId)
      .maybeSingle();
    if (error) {
      // Table might not exist yet (migration not run) - return defaults
      if (error.code === '42P01') { // undefined_table
        return {
          chatbot_enabled: true,      // DEFAULT ON
          ticket_assist_enabled: true, // DEFAULT ON
          auto_reply_enabled: false,
          auto_reply_from: null,
        };
      }
      throw error;
    }
    // DEFAULT ON if no row exists (new org)
    return data ?? {
      chatbot_enabled: true,      // DEFAULT ON
      ticket_assist_enabled: true, // DEFAULT ON
      auto_reply_enabled: false,   // DEFAULT OFF (opt-in)
      auto_reply_from: null,
    };
  } catch {
    return {
      chatbot_enabled: true,      // DEFAULT ON
      ticket_assist_enabled: true, // DEFAULT ON
      auto_reply_enabled: false,
      auto_reply_from: null,
    };
  }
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