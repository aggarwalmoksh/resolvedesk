const featureVariables = {
  ticketAssist: 'AI_TICKET_ASSIST_ENABLED',
  chatbot: 'AI_CHATBOT_ENABLED',
};

// Pass a workspace ID resolved by authentication or the trusted ticket job.
// A flag supplements authorization and cannot grant workspace access.
export function isAiFeatureEnabled(feature, workspaceId, env = process.env) {
  if (!workspaceId || !Object.hasOwn(featureVariables, feature) ||
      env[featureVariables[feature]] !== 'true') return false;

  return (env.AI_ENABLED_WORKSPACE_IDS || '')
    .split(',')
    .some(id => id.trim() === workspaceId);
}
