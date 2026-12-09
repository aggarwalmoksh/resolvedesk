import { classifyComplaint as azure } from './azureTriage.js';
import { classifyComplaint as decision } from './jevTriage.js';

export function triageProvider(env = process.env) {
  const provider = env.AI_TRIAGE_PROVIDER?.trim().toLowerCase() || 'azure';
  if (provider === 'azure') return {
    name: provider, configured: Boolean(env.AZURE_OPENAI_BASE_URL && env.AZURE_OPENAI_API_KEY), classify: azure,
  };
  if (provider !== 'jev' && provider !== 'laya') throw new Error('Unknown AI_TRIAGE_PROVIDER.');
  return {
    name: provider, configured: Boolean(env.AI_GATEWAY_API_KEY),
    classify: text => decision(text, provider),
  };
}
