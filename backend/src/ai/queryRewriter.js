// Deterministic template-based query rewriter with Hinglish/English support
// Maps user language to policy vocabulary for better retrieval

const ENGLISH_EXPANSIONS = {
  // Refund / Money back
  'refund': 'refund reimbursement money back return policy eligibility window',
  'reimburse': 'refund reimbursement money back',
  'money back': 'refund reimbursement money back',
  'return': 'return refund replacement exchange',
  'replace': 'replacement exchange refund',
  'exchange': 'exchange replacement return',
  'partial refund': 'partial refund condition deduction',

  // Cancel
  'cancel': 'cancellation order cancel refund before dispatch',
  'cancellation': 'cancellation order cancel refund',
  'cancel order': 'cancellation order cancel refund before dispatch',

  // Delivery / Late
  'late': 'shipping delivery delay late transit time',
  'delay': 'shipping delivery delay late transit',
  'deliver': 'shipping delivery transit',
  'delivery': 'shipping delivery transit courier',
  'shipping': 'shipping delivery transit courier',
  'courier': 'courier shipping delivery transit',
  'tracking': 'shipping delivery tracking courier',
  'track': 'shipping delivery tracking courier',
  'estimated delivery': 'shipping delivery transit time estimated delivery',

  // Billing / Charges
  'charge': 'billing charge payment transaction',
  'charged': 'billing charge payment',
  'billing': 'billing charge payment invoice',
  'paid': 'billing payment charge',
  'payment': 'billing payment charge transaction',
  'duplicate': 'duplicate charge billing refund',
  'twice': 'duplicate charge billing refund',
  'unauthorized': 'unauthorized charge billing fraud refund',
  'double charge': 'duplicate charge billing refund',
  'extra charge': 'billing charge payment duplicate refund',

  // Damaged / Wrong / Missing
  'damaged': 'damaged defective spoiled incorrect item replacement',
  'defective': 'damaged defective spoiled incorrect item replacement',
  'broken': 'damaged broken defective replacement',
  'wrong': 'incorrect item wrong product replacement',
  'incorrect': 'incorrect item wrong product replacement',
  'spoiled': 'damaged defective spoiled incorrect item replacement',
  'missing': 'missing item not delivered proof delivery investigation',
  'not received': 'missing item not delivered proof delivery investigation',
  'not delivered': 'missing item not delivered proof delivery investigation',
  'lost': 'lost transit missing item investigation',

  // SLA / Escalation
  'sla': 'support SLA response time resolution escalation',
  'response time': 'support SLA response time resolution',
  'escalate': 'escalation support SLA owner',
  'escalation': 'escalation support SLA owner',
  'manager': 'escalation support SLA owner admin',
  'owner': 'workspace owner escalation approval',
  'supervisor': 'escalation support SLA owner admin',
};

const HINGLISH_EXPANSIONS = {
  // Refund / Money back
  'wapas': 'refund reimbursement money back return',
  'vaapas': 'refund reimbursement money back return',
  'paise wapas': 'refund reimbursement money back return policy',
  'paise waapas': 'refund reimbursement money back return policy',
  'refund karo': 'refund reimbursement money back return policy',
  'wapas karo': 'refund reimbursement money back return policy',
  'paise return': 'refund reimbursement money back return policy',
  'refund chahiye': 'refund reimbursement money back return policy',

  // Cancel
  'cancel karo': 'cancellation order cancel refund before dispatch',
  'cancel karna': 'cancellation order cancel refund before dispatch',
  'order cancel': 'cancellation order cancel refund before dispatch',

  // Delivery / Late
  'late hai': 'shipping delivery delay late transit',
  'der hai': 'shipping delivery delay late transit',
  'delivery late': 'shipping delivery delay late transit',
  'kab aayega': 'shipping delivery transit time estimated delivery',
  'kab milega': 'shipping delivery transit time estimated delivery',
  'tracking': 'shipping delivery tracking courier',
  'track karo': 'shipping delivery tracking courier',

  // Billing / Charges
  'double charge': 'duplicate charge billing refund unauthorized',
  'double paise': 'duplicate charge billing refund unauthorized',
  'extra charge': 'billing charge payment duplicate refund',
  'galat charge': 'unauthorized charge billing fraud refund',
  'wrong charge': 'unauthorized charge billing fraud refund',
  'upi refund': 'refund reimbursement upi digital wallet timeline',
  'card refund': 'refund reimbursement credit card debit card timeline',

  // Damaged / Wrong / Missing
  'khrab': 'damaged defective spoiled incorrect item replacement',
  'tuta': 'damaged broken defective replacement',
  'galat item': 'incorrect item wrong product replacement',
  'galat saman': 'incorrect item wrong product replacement',
  'missing hai': 'missing item not delivered proof delivery investigation',
  'nahi mila': 'missing item not delivered proof delivery investigation',
  'gum ho gaya': 'lost transit missing item investigation',

  // SLA / Escalation
  'shikayat': 'complaint support SLA escalation',
  'complaint karo': 'complaint support SLA escalation',
  'manager se baat': 'escalation support SLA owner admin',
  'owner se baat': 'workspace owner escalation approval',

  // Fillers (strip these by mapping to empty)
  'ji': '',
  'please': '',
  'pls': '',
  'help': '',
  'madad': '',
  'kripya': '',
};

// Filler words to strip
const FILLER_WORDS = new Set([
  'please', 'pls', 'help', 'madad', 'kripya', 'ji', 'thanks', 'thank you',
  'kindly', 'urgent', 'asap', 'immediately', 'need', 'want', 'would like',
]);

/**
 * Extract entities from query (order IDs, amounts, dates)
 */
function extractEntities(text) {
  const lower = text.toLowerCase();
  const entities = {};

  // Order ID (6+ digits)
  const orderMatch = lower.match(/\b\d{6,}\b/);
  if (orderMatch) entities.orderId = orderMatch[0];

  // Amount with currency
  const amountMatch = lower.match(/(\d+[.,]?\d*)\s*(inr|rs|₹|usd|\$)/i);
  if (amountMatch) entities.amount = amountMatch[0];

  // Date (DD/MM/YYYY or DD-MM-YYYY)
  const dateMatch = lower.match(/\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/);
  if (dateMatch) entities.date = dateMatch[0];

  return entities;
}

/**
 * Deterministic template-based query rewriting.
 * Expands user terms to policy vocabulary.
 */
export function rewriteQueryTemplate(raw) {
  if (!raw || typeof raw !== 'string') {
    return { query: '', entities: {}, expanded: false };
  }

  const lower = raw.toLowerCase().trim();
  let expanded = lower;
  let matchedAny = false;

  // Apply Hinglish FIRST (more specific)
  for (const [trigger, expansion] of Object.entries(HINGLISH_EXPANSIONS)) {
    if (lower.includes(trigger)) {
      if (expansion) {
        expanded += ' ' + expansion;
      }
      matchedAny = true;
    }
  }

  // Then English expansions
  for (const [trigger, expansion] of Object.entries(ENGLISH_EXPANSIONS)) {
    if (lower.includes(trigger)) {
      if (expansion) {
        expanded += ' ' + expansion;
      }
      matchedAny = true;
    }
  }

  // Extract entities
  const entities = extractEntities(lower);

  return {
    query: expanded.trim(),
    entities,
    expanded: matchedAny,
    original: raw,
  };
}

/**
 * Check if template rewrite was effective (found expansions)
 */
export function needsLlmRewrite(templateResult) {
  return !templateResult.expanded || templateResult.query === templateResult.original.toLowerCase();
}

/**
 * LLM-based query rewriting using Azure OpenAI (fallback for complex queries).
 * Requires Azure OpenAI configured with chat completion.
 */
export async function rewriteQueryWithAzure(raw, templateResult) {
  const {
    AZURE_OPENAI_BASE_URL: baseURL,
    AZURE_OPENAI_DEPLOYMENT: deployment,
    AZURE_OPENAI_API_KEY: apiKey,
  } = process.env;

  if (!baseURL || !apiKey || !deployment) {
    console.warn('Azure not configured, skipping LLM rewrite');
    return templateResult;
  }

  const prompt = `
Rewrite the user's question as a precise search query for a customer support policy database.
Expand synonyms. Map to policy vocabulary: refund, shipping, billing, cancellation, SLA, damaged, missing, duplicate charge.
Include any order IDs, amounts, or dates found.
Output ONLY JSON: { "query": "...", "intent": "...", "entities": {...} }

User: "${raw}"
`;

  try {
    const endpoint = new URL(baseURL);
    endpoint.pathname = '/openai/v1/chat/completions';

    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
      body: JSON.stringify({
        model: deployment,
        messages: [
          { role: 'system', content: 'You are a query rewriter for a policy search system. Output only valid JSON.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0,
        max_tokens: 300,
        response_format: { type: 'json_object' },
      }),
    });

    if (!response.ok) {
      throw new Error(`Azure rewrite failed: ${response.status}`);
    }

    const body = await response.json();
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error('Empty response');

    const parsed = JSON.parse(content);
    return {
      query: parsed.query || templateResult.query,
      entities: { ...templateResult.entities, ...parsed.entities },
      expanded: true,
      original: raw,
      intent: parsed.intent,
      usedLlm: true,
    };
  } catch (error) {
    console.warn('LLM rewrite failed, using template:', error.message);
    return templateResult;
  }
}

/**
 * Main entry point: rewrite query with template, fallback to Azure if needed.
 */
export async function rewriteQuery(raw) {
  const templateResult = rewriteQueryTemplate(raw);

  // If template didn't expand anything, try LLM
  if (needsLlmRewrite(templateResult)) {
    return rewriteQueryWithAzure(raw, templateResult);
  }

  return templateResult;
}

/**
 * Synchronous version for when you don't want LLM fallback.
 */
export function rewriteQuerySync(raw) {
  return rewriteQueryTemplate(raw);
}