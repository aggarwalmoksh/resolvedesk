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

import { chooseAction, autoReplyEnabled, isAutoReplyActiveForTurn } from './src/ai/autoResolution.js';

test('a customer-visible refund FAQ can be answered without escalating a refund decision', async () => {
  const result = await chooseAction(job, {
    search: async ({ audience, orgId }) => {
      assert.equal(audience, 'customer');
      assert.equal(orgId, job.orgId);
      return [{ ...policy, policyId: 'policy' }];
    },
    infer: async () => ({ action: 'reply', reply: 'Verify both charges.', sources: [0] }),
  });
  assert.equal(result.action, 'reply');
  assert.deepEqual(result.refs, [{ policyId: 'policy', version: 3 }]);
});

test('a refund request missing required details can ask for them before handing off', async () => {
  const result = await chooseAction({ ...job, latest: 'My item arrived damaged, I want a refund' }, {
    search: async () => [{ ...policy, policyId: 'policy' }],
    infer: async () => ({ action: 'reply', reply: 'Please share your order number and photos of the damaged item and shipping label.', sources: [0] }),
  });
  assert.equal(result.action, 'reply');
  assert.match(result.reply, /order number/i);
});

test('unsupported answers and out-of-range citations never become outbound drafts', async () => {
  const result = await chooseAction(job, {
    search: async () => [], infer: async () => ({ action: 'reply', reply: 'Refund sent.', sources: [1] }),
  });
  assert.equal(result.action, 'refund_handoff');
  assert.equal(result.reply, '');
});

test('outbound rollout requires both an opt-in and a new customer turn', () => {
  const env = { AI_AUTO_REPLY_ENABLED: 'true', AI_AUTO_REPLY_FROM: '2026-12-09T00:00:00Z' };
  assert.equal(autoReplyEnabled('2026-12-09T01:00:00Z', env), true);
  assert.equal(autoReplyEnabled('2026-12-08T01:00:00Z', env), false);
  assert.equal(autoReplyEnabled(env.AI_AUTO_REPLY_FROM, env), true);
  for (const missing of [null, undefined, 'invalid']) {
    assert.equal(autoReplyEnabled(missing, env), false);
  }
  assert.equal(autoReplyEnabled('2026-12-09T01:00:00Z', {}), false);

  assert.equal(isAutoReplyActiveForTurn({
    receivedAt: '2026-12-09T01:00:00Z',
    flags: { auto_reply_enabled: true, auto_reply_from: '2026-12-09T00:00:00Z' },
    env: {},
  }), true);
  assert.equal(isAutoReplyActiveForTurn({
    receivedAt: '2026-12-08T01:00:00Z',
    flags: { auto_reply_enabled: true, auto_reply_from: '2026-12-09T00:00:00Z' },
    env: {},
  }), false);
  assert.equal(isAutoReplyActiveForTurn({
    receivedAt: '2026-12-09T01:00:00Z',
    flags: { auto_reply_enabled: false, auto_reply_from: '2026-12-09T00:00:00Z' },
    env,
  }), false);
});

import { handleAutoTurn } from './src/ai/autoResolution.js';

test('a refund handoff reserves the turn before sending and keeps the private summary off Telegram', async () => {
  const calls = [];
  const scope = { org_id: 'a', complaint_id: 'b', message_id: 'c' };
  const ticket = { id: 'b', bot_id: 'bot', telegram_chat_id: 42 };
  const handlers = {
    decide: async () => ({ action: 'refund_handoff', refs: [] }),
    loadBot: async () => ({status:'active'}), decrypt: () => 'test',
    rpc: async (name, args) => {
      calls.push(name);
      if (name === 'reserve_auto_turn') {
        assert.match(args.p_note, /Private assessment/);
        return { data: calls.length === 1 ? 'send' : 'skip' };
      }
      assert.equal(args.p_receipt, 70);
      return {};
    },
    send: async (_, chat, text) => {
      assert.equal(chat, 42);
      assert.doesNotMatch(text, /Private assessment/);
      calls.push('telegram');
      return {result:{message_id:70}};
    },
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    await handleAutoTurn(scope, ticket, [], 'Refund please', async () => 'Private assessment', handlers);
  }
  assert.deepEqual(calls, ['reserve_auto_turn','telegram','settle_auto_turn','reserve_auto_turn']);
});
