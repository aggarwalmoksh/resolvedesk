import { randomUUID } from 'node:crypto';
import '../src/config.js';
import { supabase } from '../src/db/supabase.js';
import { indexPolicyVersion } from '../src/ai/policyIndexer.js';
import { DEMO_POLICIES } from '../../shared/demoPolicies.js';

export const BUSINESS_POLICIES = [
  ...DEMO_POLICIES,
  {
    title: 'Customer Return, Refund & Replacement Policy',
    audience: 'customer',
    status: 'published',
    body: `# Customer Return, Refund & Replacement Policy

## 1. Scope & Eligibility Window
This policy applies to all orders placed through our storefront and official support channels. Customers may request a replacement, store credit, or refund within 7 calendar days of confirmed delivery, unless a shorter window is specified below for perishable or damaged goods.

## 2. Damaged, Defective, or Incorrect Items
If an order arrives damaged, defective, spoiled, or contains the wrong item or quantity, customers must report the issue within 48 hours of delivery.

To process the claim quickly, support requires the order number and clear photographs showing the outer shipping label and the affected product. Once verified, we offer a free priority replacement or a 100% refund to the original payment method at no return shipping cost.

## 3. Missing Items & Undelivered Orders
If tracking shows an order as delivered but the customer did not receive it, the customer must report the issue within 72 hours of the marked delivery timestamp so we can open a carrier proof-of-delivery investigation.

Carrier investigations take up to 3 business days. If the carrier confirms misdelivery or loss in transit, we will immediately issue a replacement shipment or a full refund.

## 4. Billing Errors & Duplicate Charges
If a customer is charged more than once for the same order, billed after a confirmed cancellation, or sees an unauthorized duplicate capture, we treat the case as high priority.

Once the transaction reference or bank/UPI reference number is matched against our payment gateway logs, duplicate captures are refunded in full within 24 hours of verification.

## 5. Order Cancellations
Orders may be cancelled for a full refund at any time before dispatch. Once a shipment has been handed over to the courier and tracking is active, cancellation is no longer guaranteed; the customer may refuse delivery at the doorstep or initiate a standard return after delivery, minus any non-recoverable return pickup fee unless the cancellation was caused by a merchant delay exceeding 48 hours past the promised dispatch date.

## 6. Non-Returnable & Final-Sale Exceptions
The following items are ineligible for return or change-of-mind refunds once delivered, except when damaged, defective, or incorrect upon arrival:
- Customized, engraved, or made-to-order products.
- Opened personal care, hygiene, or perishable consumable items.
- Digital gift cards, promotional vouchers, and clearance items marked Final Sale at checkout.

## 7. Refund Methods & Settlement Timelines
Approved refunds are issued back to the original payment method unless the customer opts for instant store credit:
- Store Credit / Wallet: Credited immediately upon approval (never expires).
- UPI & Digital Wallets: 24 to 48 business hours after approval.
- Debit / Credit Cards & Net Banking: 5 to 7 business days depending on the issuing bank's settlement cycle.

## 8. Partial Refunds & Condition Deductions
For voluntary change-of-mind returns (non-defective items returned within 7 days), products must be unused, unwashed, and in original packaging with tags intact. Returns missing original accessories or showing signs of use may receive a partial refund of up to 80% or be returned to the customer.`,
  },
  {
    title: 'Shipping, Delivery & Order Delay Policy',
    audience: 'customer',
    status: 'published',
    body: `# Shipping, Delivery & Order Delay Policy

## 1. Order Processing & Dispatch Cutoffs
Orders placed before 2:00 PM local time on business days (Monday through Saturday, excluding public holidays) are processed and handed to our courier partner the same day. Orders placed after 2:00 PM or on holidays ship the next business day.

## 2. Standard & Express Delivery Windows
- Standard Delivery: 3 to 5 business days after dispatch for metro areas, and 5 to 7 business days for non-metro or remote pin codes.
- Express / Same-Day Delivery: Delivered within the promised slot or by 9:00 PM on the scheduled date where serviceable.

Delivery dates displayed at checkout are estimated transit windows unless the customer selected a guaranteed Express slot.

## 3. Delayed Shipments & Time-Sensitive Event Orders
If an order misses its guaranteed Express delivery slot or is delayed more than 48 hours beyond the maximum estimated delivery window without a weather or force-majeure hold:
- Customers with an active upcoming event or urgent deadline may request immediate cancellation and a full refund prior to delivery, or a priority re-dispatch where available.
- If the delayed package is still needed, customers are eligible for a shipping fee waiver (or a 10% courtesy store credit on prepaid orders) once delivery is completed.

## 4. Failed Delivery Attempts & Address Corrections
Couriers make up to 3 delivery attempts over consecutive business days. If delivery fails due to an incorrect address, unreachable phone number, or customer unavailability, the customer must confirm updated address details within 48 hours before the parcel is returned to origin (RTO).

Address changes after dispatch are subject to courier re-routing availability and may add 24 to 48 hours to transit time.

## 5. Lost-in-Transit Criteria
A shipment is officially classified as lost in transit if tracking shows no scan movement for 5 consecutive business days (or 48 hours for Express shipments). Upon reaching this threshold, the customer does not need to wait further and may choose an immediate free replacement or a 100% refund.`,
  },
  {
    title: 'Internal Support SLA, Refund Approval & Escalation SOP',
    audience: 'staff',
    status: 'published',
    body: `# Internal Support SLA, Refund Approval & Escalation SOP

## 1. Ticket Priority & SLA Targets
All incoming customer tickets must be triaged by severity and handled within the following first-response and resolution SLAs:
- Urgent (First response <= 15 minutes; resolution/escalation <= 2 hours): Ongoing unauthorized charges, safety hazards, fraud alerts, or active severe harm.
- High (First response <= 1 hour; resolution <= 8 business hours): Event/time-sensitive delivery misses, confirmed defective or spoiled items, locked accounts blocking active orders.
- Medium (First response <= 4 business hours; resolution <= 24 business hours): Standard late deliveries, general refund inquiries, address updates, invoice requests.
- Low (First response <= 12 business hours; resolution <= 48 business hours): Product questions, feedback, feature requests, routine order status checks.

## 2. Mandatory Refund Verification Checklist
Before recommending or approving any refund, the reviewing agent must verify all four items in the order and payment system:
1. Order ID matches the customer's Telegram handle, phone number, or registered email.
2. Payment capture status is Settled (do not refund Pending/Failed authorizations that automatically reverse).
3. Claim falls within policy time limits (48 hours for damaged/wrong items, 72 hours for marked-delivered missing parcels, 7 days for standard returns).
4. Supporting evidence is attached for physical claims (photo of item + shipping label) or billing claims (UTR/ARN/gateway duplicate transaction ID).

If any required item is missing, set recommendation to need_more_evidence and ask the customer specifically for the missing proof—never guess or promise a payout.

## 3. Approval Authority Tiers & Financial Limits
- Tier 1 (Support Agent): Authorized to approve verified duplicate charges or order cancellations prior to dispatch up to INR 1,500 (or USD 20) after completing the verification checklist.
- Tier 2 (Team Lead / Admin): Required for refunds between INR 1,501 and INR 10,000 (or USD 21–125), post-dispatch cancellations, and goodwill credits above 10%.
- Tier 3 (Workspace Owner): Mandatory for refunds exceeding INR 10,000 (USD 125), suspected fraud/chargeback disputes, repeat-claim accounts, and out-of-policy exceptions.

## 4. Fraud & Chargeback Red Flags (Auto-Escalate to Owner)
Route immediately to human review by the Workspace Owner and decline autonomous approval if any of the following apply:
- Customer has 3 or more "item not received" or "damaged" refund claims in the past 60 days.
- Customer requests refund payout to a different bank account, UPI ID, or card than the original payment source.
- Customer threatens chargeback while payment is already marked Refund Initiated or under active bank dispute (to prevent double payout).

## 5. Communication & Confidentiality Guardrails
- Never disclose internal approval thresholds, fraud flags, internal risk scores, or staff-only SOP rules in customer replies.
- Never confirm a refund is approved until a human reviewer records the decision in ResolveDesk.
- Always state exact settlement timelines (24–48 hours for UPI/wallets, 5–7 business days for cards/banks) and include the ticket reference number.`,
  },
];

if (!supabase) {
  console.error('Supabase is not configured.');
  process.exit(1);
}

const targetOrgIds = process.argv.slice(2);
if (!targetOrgIds.length) {
  console.error('Usage: node scripts/seed-business-policies.mjs <org_id> [org_id...]');
  process.exit(1);
}

for (const orgId of targetOrgIds) {
  const { data: existing, error: loadErr } = await supabase
    .from('workspace_policy_versions')
    .select('policy_id, title, version')
    .eq('org_id', orgId);
  if (loadErr) throw loadErr;

  const existingByTitle = new Map();
  for (const row of existing || []) {
    const prev = existingByTitle.get(row.title);
    if (!prev || row.version > prev.version) existingByTitle.set(row.title, row);
  }

  for (const template of BUSINESS_POLICIES) {
    const prev = existingByTitle.get(template.title);
    const policyId = prev?.policy_id || randomUUID();
    const version = (prev?.version || 0) + 1;

    const { data: inserted, error: insertErr } = await supabase
      .from('workspace_policy_versions')
      .insert({
        org_id: orgId,
        policy_id: policyId,
        version,
        title: template.title,
        body: template.body,
        audience: template.audience,
        status: template.status,
      })
      .select()
      .single();
    if (insertErr) throw insertErr;

    const indexSummary = await indexPolicyVersion(inserted);
    console.log(
      JSON.stringify({
        orgId,
        policyId,
        version,
        title: template.title,
        audience: template.audience,
        ...indexSummary,
      }),
    );
  }
}
