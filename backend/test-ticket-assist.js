import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAssistNote } from './src/ai/refundReview.js';

const job = { orgId: 'test-org', history: [], latest: 'I was charged twice.', refund: true };
const policy = { title: 'Duplicate charges', version: 3, section: 'Section 1', excerpt: 'Verify both charges.' };

test('refund handoff binds staff policy lookup to the ticket workspace and cites the version', async () => {
  const note = await buildAssistNote(job, {
    search: async ({ orgId, audience }) => {
      assert.equal(orgId, job.orgId);
      assert.equal(audience, 'staff');
      return [policy];
    },
    infer: async () => ({
      citations: [0], summary: 'Customer reports two charges.', evidence: 'Only the request is available.',
      missing: 'Second transaction record.', recommendation: 'need_more_evidence',
    }),
  });
  assert.match(note, /Second transaction record/);
  assert.match(note, /need_more_evidence/);
  assert.match(note, /Duplicate charges v3, Section 1/);
});

test('missing policy or unavailable inference leaves a refund for human review', async () => {
  const unavailable = async () => { throw new Error('unavailable'); };
  for (const search of [unavailable, async () => [policy]]) {
    assert.match(await buildAssistNote(job, { search, infer: unavailable }), /Human review required/);
  }
});

test('routine support drafts request customer-visible policy only', async () => {
  let audience;
  const note = await buildAssistNote({ ...job, refund: false }, {
    search: async query => { audience = query.audience; return [policy]; },
    infer: async () => ({ citations: [0], action: 'ask_for_details', draft: 'Can you provide the order number?' }),
  });
  assert.equal(audience, 'customer');
  assert.match(note, /provide the order number/);
});
