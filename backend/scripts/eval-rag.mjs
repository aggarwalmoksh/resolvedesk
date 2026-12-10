import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../src/config.js';
import { store } from '../src/db/store.js';
import { searchPublishedPolicies } from '../src/ai/policies.js';
import { rewriteQuerySync } from '../src/ai/queryRewriter.js';
import { answerWorkspaceQuestion } from '../src/ai/workspaceAssistant.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const seedSource = fs.readFileSync(path.join(__dirname, 'seed-business-policies.mjs'), 'utf8');
const match = seedSource.match(/export const BUSINESS_POLICIES = (\[[\s\S]*?\n\]);/);
const BUSINESS_POLICIES = match ? Function(`return ${match[1]}`)() : [];

const DEMO_ORG_ID = 'a8a8ab80-473b-448f-b813-43fedf55794c';
const PARTICIPANT = { id: '2e07b78a-f770-4832-9a15-7c71594bc733', role: 'owner' };

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'or', 'and',
]);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[–—]/g, '-')
    .replace(/[^\p{L}\p{N}₹$%.-]+/gu, ' ')
    .split(/\s+/)
    .map(t => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter(t => t && !STOPWORDS.has(t));
}

function computeTokenF1(prediction, reference) {
  const predTokens = tokenize(prediction);
  const refTokens = tokenize(reference);
  if (!predTokens.length && !refTokens.length) return { precision: 1, recall: 1, f1: 1 };
  if (!predTokens.length || !refTokens.length) return { precision: 0, recall: 0, f1: 0 };

  const refCounts = new Map();
  for (const t of refTokens) refCounts.set(t, (refCounts.get(t) || 0) + 1);

  let overlap = 0;
  for (const t of predTokens) {
    const count = refCounts.get(t) || 0;
    if (count > 0) {
      overlap += 1;
      refCounts.set(t, count - 1);
    }
  }

  if (overlap === 0) return { precision: 0, recall: 0, f1: 0 };
  const precision = overlap / predTokens.length;
  const recall = overlap / refTokens.length;
  const f1 = (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}

function extractNumbers(text) {
  return [...String(text || '').matchAll(/\d+(?:,\d+)*(?:\.\d+)?/g)].map(m => m[0].replace(/,/g, ''));
}

function computeFaithfulness(answer, citations, grounded) {
  const text = String(answer || '').trim();
  if (!text) return 0;

  if (!grounded || !citations?.length) {
    // Faithful abstention when no citations are claimed
    return /\b(do not specify|couldn't find|no published policy)\b/i.test(text) ? 1 : 0;
  }

  const evidenceText = citations
    .map(c => [c.title, c.section, c.excerpt, c.childExcerpt].filter(Boolean).join(' '))
    .join(' ');
  const evidenceTokens = new Set(tokenize(evidenceText));
  const evidenceNumbers = new Set(extractNumbers(evidenceText));

  const statements = text
    .split(/\n+|(?<=[.!?])\s+/)
    .map(s => s.replace(/^[•\-*]\s*/, '').trim())
    .filter(Boolean);

  if (!statements.length) return 0;

  let supported = 0;
  for (const stmt of statements) {
    const stmtTokens = tokenize(stmt);
    if (!stmtTokens.length) continue;
    const stmtNumbers = extractNumbers(stmt);
    const allNumbersSupported = stmtNumbers.every(n => evidenceNumbers.has(n));
    const matched = stmtTokens.filter(t => evidenceTokens.has(t)).length;
    const tokenSupport = matched / stmtTokens.length;
    if (allNumbersSupported && tokenSupport >= 0.7) {
      supported += 1;
    }
  }

  return supported / statements.length;
}

function sectionKey(row) {
  return `${row.title}::${row.section}`;
}

function computeRetrievalMetrics(retrieved, expectedSections) {
  const expectedSet = new Set(expectedSections);
  const ranks = [];
  for (let i = 0; i < retrieved.length; i += 1) {
    if (expectedSet.has(sectionKey(retrieved[i]))) {
      ranks.push(i + 1);
    }
  }

  const firstRank = ranks.length ? ranks[0] : null;
  const mrr = firstRank ? 1 / firstRank : 0;

  const recallAt = {};
  for (const k of [1, 3, 5]) {
    const topK = new Set(retrieved.slice(0, k).map(sectionKey));
    let hits = 0;
    for (const target of expectedSet) {
      if (topK.has(target)) hits += 1;
    }
    recallAt[k] = hits / expectedSet.size;
  }

  return { recallAt, mrr, firstRank };
}

const DEMO_CASES = [
  {
    query: 'How long do UPI vs card refunds take?',
    expectedSections: ['Refund & Cancellation Policy::3. Refund Settlement Timelines'],
    referenceAnswer: 'UPI & Digital Wallets: 24 to 48 business hours after approval. Debit / Credit Cards & Net Banking: 5 to 7 business days depending on the issuing bank settlement cycle.',
  },
  {
    query: "What is an agent's refund approval limit?",
    expectedSections: ['Escalation & SLA Guidelines::2. Refund Approval Limits'],
    referenceAnswer: 'Agents may approve verified refunds up to ₹2,000 (after verifying order ID and settled payment); amounts above ₹2,000 require admin approval, and refunds above ₹10,000 require workspace owner approval.',
  },
  {
    query: 'When is a customer eligible for a refund on a damaged or delayed order?',
    expectedSections: ['Refund & Cancellation Policy::1. Eligibility & Damaged Items'],
    referenceAnswer: 'Customers are eligible for a full refund or free replacement within 7 days of delivery if the order arrived damaged, incomplete, or delayed beyond 48 hours of the promised window.',
  },
  {
    query: 'How quickly are duplicate charges refunded?',
    expectedSections: ['Refund & Cancellation Policy::2. Duplicate Charges'],
    referenceAnswer: 'Duplicate charges are refunded automatically within 24 hours of verifying the transaction ID, or within 3–5 business days if manual bank reconciliation is required.',
  },
  {
    query: 'What is the SLA response time for urgent and high priority tickets?',
    expectedSections: ['Escalation & SLA Guidelines::1. First-Response & Resolution SLAs'],
    referenceAnswer: 'Urgent billing and damaged product tickets must be acknowledged within 15 minutes (resolution or escalation within 2 hours). High-priority tickets require first response within 1 hour, and standard medium-priority tickets within 4 business hours.',
  },
  {
    query: 'Who approves refunds above ₹2,000 and above ₹10,000?',
    expectedSections: ['Escalation & SLA Guidelines::2. Refund Approval Limits'],
    referenceAnswer: 'Agents may approve verified refunds up to ₹2,000; amounts above ₹2,000 require admin approval, and refunds above ₹10,000 require workspace owner approval.',
  },
  {
    query: 'How fast is store credit or wallet refund credited?',
    expectedSections: ['Refund & Cancellation Policy::3. Refund Settlement Timelines'],
    referenceAnswer: 'Store Credit / Wallet: Credited immediately upon approval.',
  },
  {
    query: 'Mera saman tuta hua aaya hai, wapas kab tak kar sakte hain?',
    expectedSections: ['Refund & Cancellation Policy::1. Eligibility & Damaged Items'],
    referenceAnswer: 'Customers are eligible for a full refund or free replacement within 7 days of delivery if the order arrived damaged, incomplete, or delayed beyond 48 hours of the promised window.',
  },
  {
    query: 'Double paise kat gaye hain, refund kitne time me aayega?',
    expectedSections: ['Refund & Cancellation Policy::2. Duplicate Charges'],
    referenceAnswer: 'Duplicate charges are refunded automatically within 24 hours of verifying the transaction ID, or within 3–5 business days if manual bank reconciliation is required.',
  },
  {
    query: 'Medium priority complaint ka response SLA kitna hai?',
    expectedSections: ['Escalation & SLA Guidelines::1. First-Response & Resolution SLAs'],
    referenceAnswer: 'Urgent billing and damaged product tickets must be acknowledged within 15 minutes (resolution or escalation within 2 hours). High-priority tickets require first response within 1 hour, and standard medium-priority tickets within 4 business hours.',
  },
  {
    query: 'Can a customer get a free replacement if delivery is delayed more than 48 hours?',
    expectedSections: ['Refund & Cancellation Policy::1. Eligibility & Damaged Items'],
    referenceAnswer: 'Customers are eligible for a full refund or free replacement within 7 days of delivery if the order arrived damaged, incomplete, or delayed beyond 48 hours of the promised window.',
  },
  {
    query: 'Debit card aur net banking refund me kitne din lagte hain?',
    expectedSections: ['Refund & Cancellation Policy::3. Refund Settlement Timelines'],
    referenceAnswer: 'Debit / Credit Cards & Net Banking: 5 to 7 business days depending on the issuing bank settlement cycle.',
  },
];

const FULL_CORPUS_CASES = [
  {
    query: 'Within how many hours must a damaged or wrong item be reported?',
    expectedSections: ['Customer Return, Refund & Replacement Policy::2. Damaged, Defective, or Incorrect Items'],
    referenceAnswer: 'If an order arrives damaged, defective, spoiled, or contains the wrong item or quantity, customers must report the issue within 48 hours of delivery.',
  },
  {
    query: 'How long does a carrier proof-of-delivery investigation take for a missing order?',
    expectedSections: ['Customer Return, Refund & Replacement Policy::3. Missing Items & Undelivered Orders'],
    referenceAnswer: 'Customers must report the issue within 72 hours of the marked delivery timestamp. Carrier investigations take up to 3 business days.',
  },
  {
    query: 'How fast are duplicate charges refunded once transaction reference is matched?',
    expectedSections: ['Customer Return, Refund & Replacement Policy::4. Billing Errors & Duplicate Charges'],
    referenceAnswer: 'Once the transaction reference or bank/UPI reference number is matched against our payment gateway logs, duplicate captures are refunded in full within 24 hours of verification.',
  },
  {
    query: 'Can an order be cancelled after dispatch?',
    expectedSections: ['Customer Return, Refund & Replacement Policy::5. Order Cancellations'],
    referenceAnswer: 'Orders may be cancelled for a full refund at any time before dispatch. Once a shipment has been handed over to the courier and tracking is active, cancellation is no longer guaranteed.',
  },
  {
    query: 'Which items are non-returnable or final sale?',
    expectedSections: ['Customer Return, Refund & Replacement Policy::6. Non-Returnable & Final-Sale Exceptions'],
    referenceAnswer: 'Customized, engraved, or made-to-order products; opened personal care, hygiene, or perishable consumable items; and digital gift cards, promotional vouchers, and clearance items marked Final Sale at checkout.',
  },
  {
    query: 'How long do UPI and card refunds take to settle?',
    expectedSections: ['Customer Return, Refund & Replacement Policy::7. Refund Methods & Settlement Timelines'],
    referenceAnswer: 'UPI & Digital Wallets: 24 to 48 business hours after approval. Debit / Credit Cards & Net Banking: 5 to 7 business days depending on the issuing bank settlement cycle.',
  },
  {
    query: 'What partial refund applies if accessories are missing on a voluntary return?',
    expectedSections: ['Customer Return, Refund & Replacement Policy::8. Partial Refunds & Condition Deductions'],
    referenceAnswer: 'Returns missing original accessories or showing signs of use may receive a partial refund of up to 80% or be returned to the customer.',
  },
  {
    query: 'What is the same-day dispatch cutoff time?',
    expectedSections: ['Shipping, Delivery & Order Delay Policy::1. Order Processing & Dispatch Cutoffs'],
    referenceAnswer: 'Orders placed before 2:00 PM local time on business days (Monday through Saturday, excluding public holidays) are processed and handed to our courier partner the same day.',
  },
  {
    query: 'How many business days does standard delivery take for metro and remote areas?',
    expectedSections: ['Shipping, Delivery & Order Delay Policy::2. Standard & Express Delivery Windows'],
    referenceAnswer: 'Standard Delivery: 3 to 5 business days after dispatch for metro areas, and 5 to 7 business days for non-metro or remote pin codes.',
  },
  {
    query: 'How many delivery attempts do couriers make before RTO?',
    expectedSections: ['Shipping, Delivery & Order Delay Policy::4. Failed Delivery Attempts & Address Corrections'],
    referenceAnswer: 'Couriers make up to 3 delivery attempts over consecutive business days, and the customer must confirm updated address details within 48 hours before RTO.',
  },
  {
    query: 'When is a shipment considered lost in transit?',
    expectedSections: ['Shipping, Delivery & Order Delay Policy::5. Lost-in-Transit Criteria'],
    referenceAnswer: 'A shipment is officially classified as lost in transit if tracking shows no scan movement for 5 consecutive business days (or 48 hours for Express shipments).',
  },
  {
    query: 'What are the first response and resolution SLAs for urgent vs medium tickets?',
    expectedSections: ['Internal Support SLA, Refund Approval & Escalation SOP::1. Ticket Priority & SLA Targets'],
    referenceAnswer: 'Urgent: First response <= 15 minutes; resolution/escalation <= 2 hours. Medium: First response <= 4 business hours; resolution <= 24 business hours.',
  },
  {
    query: 'What is the refund approval limit for Tier 1 support agents vs Tier 2 admins?',
    expectedSections: ['Internal Support SLA, Refund Approval & Escalation SOP::3. Approval Authority Tiers & Financial Limits'],
    referenceAnswer: 'Tier 1 (Support Agent): up to INR 1,500 (or USD 20). Tier 2 (Team Lead / Admin): between INR 1,501 and INR 10,000 (or USD 21–125). Tier 3 (Workspace Owner): exceeding INR 10,000 (USD 125).',
  },
  {
    query: 'When should a refund request trigger a fraud escalation to the Workspace Owner?',
    expectedSections: ['Internal Support SLA, Refund Approval & Escalation SOP::4. Fraud & Chargeback Red Flags (Auto-Escalate to Owner)'],
    referenceAnswer: 'If customer has 3 or more item not received or damaged refund claims in the past 60 days, requests payout to a different bank account/UPI/card, or threatens chargeback while Refund Initiated.',
  },
  {
    query: 'What confidentiality guardrails apply when replying to customers about refunds?',
    expectedSections: ['Internal Support SLA, Refund Approval & Escalation SOP::5. Communication & Confidentiality Guardrails'],
    referenceAnswer: 'Never disclose internal approval thresholds, fraud flags, internal risk scores, or staff-only SOP rules in customer replies, and never confirm a refund is approved until a human reviewer records the decision.',
  },
];

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarizeRows(rows) {
  const avg = key => rows.reduce((acc, r) => acc + r[key], 0) / rows.length;
  const latencies = rows.map(r => r.latencyMs);
  return {
    'Recall@1': Number(avg('recallAt1').toFixed(4)),
    'Recall@3': Number(avg('recallAt3').toFixed(4)),
    'Recall@5': Number(avg('recallAt5').toFixed(4)),
    MRR: Number(avg('mrr').toFixed(4)),
    F1: Number(avg('f1').toFixed(4)),
    AnswerPrecision: Number(avg('precision').toFixed(4)),
    AnswerRecall: Number(avg('recall').toFixed(4)),
    Faithfulness: Number(avg('faithfulness').toFixed(4)),
    p50LatencyMs: Number(percentile(latencies, 50).toFixed(2)),
    p95LatencyMs: Number(percentile(latencies, 95).toFixed(2)),
  };
}

async function runSuite(name, orgId, cases) {
  const rows = [];
  for (const item of cases) {
    const t0 = performance.now();
    const rewritten = rewriteQuerySync(item.query);
    const retrieved = await searchPublishedPolicies({
      orgId,
      audience: 'staff',
      query: rewritten.query,
    });
    const ret = computeRetrievalMetrics(retrieved, item.expectedSections);

    const response = await answerWorkspaceQuestion({
      orgId,
      participant: PARTICIPANT,
      question: item.query,
      canViewAnalytics: true,
    });
    const latencyMs = performance.now() - t0;

    const f1Stats = computeTokenF1(response.answer, item.referenceAnswer);
    const faithfulness = computeFaithfulness(
      response.answer,
      response.citations,
      response.grounded,
    );

    rows.push({
      query: item.query,
      kind: response.kind,
      recallAt1: ret.recallAt[1],
      recallAt3: ret.recallAt[3],
      recallAt5: ret.recallAt[5],
      mrr: ret.mrr,
      firstRank: ret.firstRank,
      f1: f1Stats.f1,
      precision: f1Stats.precision,
      recall: f1Stats.recall,
      faithfulness,
      latencyMs,
      answer: response.answer,
      citations: (response.citations || []).map(c => `${c.title} :: ${c.section}`),
      expected: item.expectedSections,
    });
  }

  return {
    name,
    count: rows.length,
    summary: summarizeRows(rows),
    rows,
  };
}

async function main() {
  const demoResult = await runSuite('Active Demo Workspace (2 policies, 5 sections)', DEMO_ORG_ID, DEMO_CASES);

  // Seed full 3-policy corpus into an ephemeral in-memory org ID (not persisted to disk)
  const fullOrgId = 'eval-full-business-corpus';
  for (let i = 0; i < BUSINESS_POLICIES.length; i += 1) {
    const p = BUSINESS_POLICIES[i];
    store.policies.push({
      org_id: fullOrgId,
      policy_id: `eval-policy-${i + 1}`,
      version: 1,
      title: p.title,
      body: p.body,
      audience: p.audience,
      status: p.status,
      published_version: 1,
      published_audience: p.audience,
      updated_at: new Date().toISOString(),
    });
  }
  const fullResult = await runSuite('Full Seeded Corpus (3 policies, 18 sections)', fullOrgId, FULL_CORPUS_CASES);
  const combinedRows = [...demoResult.rows, ...fullResult.rows];

  console.log(JSON.stringify({
    combined: {
      name: 'Combined Evaluation (Demo + Full Corpus)',
      count: combinedRows.length,
      summary: summarizeRows(combinedRows),
    },
    suites: [
      { name: demoResult.name, count: demoResult.count, summary: demoResult.summary },
      { name: fullResult.name, count: fullResult.count, summary: fullResult.summary },
    ],
    demoFailuresOrLowF1: demoResult.rows
      .filter(r => r.recallAt1 < 1 || r.f1 < 0.5 || r.faithfulness < 1)
      .map(({ query, kind, firstRank, recallAt1, recallAt3, f1, faithfulness, answer, expected, citations }) => ({
        query, kind, firstRank, recallAt1, recallAt3, f1: Number(f1.toFixed(3)), faithfulness, expected, citations, answer,
      })),
    fullCorpusFailuresOrLowF1: fullResult.rows
      .filter(r => r.recallAt1 < 1 || r.f1 < 0.5 || r.faithfulness < 1)
      .map(({ query, kind, firstRank, recallAt1, recallAt3, f1, faithfulness, answer, expected, citations }) => ({
        query, kind, firstRank, recallAt1, recallAt3, f1: Number(f1.toFixed(3)), faithfulness, expected, citations, answer,
      })),
  }, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
