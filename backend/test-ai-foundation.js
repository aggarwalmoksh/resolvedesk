import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { classifyComplaint } from './src/ai/azureTriage.js';
import { isAiFeatureEnabled, clearAiFeatureCache } from './src/ai/featureFlags.js';

const workspace = 'workspace-demo';

test('AI feature flags default off and require a workspace on the allowlist', async () => {
  clearAiFeatureCache();
  assert.equal(await isAiFeatureEnabled('chatbot', workspace, {}), false);
  const env = {
    AI_CHATBOT_ENABLED: 'true',
    AI_TICKET_ASSIST_ENABLED: 'false',
    AI_ENABLED_WORKSPACE_IDS: `workspace-other, ${workspace} `,
  };
  assert.equal(await isAiFeatureEnabled('chatbot', workspace, env), true);
  assert.equal(await isAiFeatureEnabled('ticketAssist', workspace, env), false);
  assert.equal(await isAiFeatureEnabled('chatbot', 'workspace-external', env), false);
  assert.equal(await isAiFeatureEnabled('chatbot', null, env), false);
  assert.equal(await isAiFeatureEnabled('unknown', workspace, env), false);
  assert.equal(await isAiFeatureEnabled('chatbot', workspace, { AI_CHATBOT_ENABLED: 'true' }), false);
});

test('triage keeps its Azure contract and does not leak provider error bodies', async t => {
  const settings = {
    AZURE_OPENAI_BASE_URL: 'https://example.openai.azure.com/openai/v1/',
    AZURE_OPENAI_DEPLOYMENT: 'test-deployment',
    AZURE_OPENAI_API_KEY: 'test-key',
  };
  for (const [name, value] of Object.entries(settings)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }

  const expected = {
    title: 'Delayed order',
    category: 'delivery',
    priority: 'high',
    categoryReason: 'The order has not arrived.',
    priorityReason: 'The delivery is time-sensitive.',
  };
  const azureReply = result => Response.json({
    choices: [{ message: { content: JSON.stringify(result) } }],
  });
  let reply = () => azureReply({ ...expected, title: '  Delayed   order  ' });
  const mockedFetch = t.mock.method(globalThis, 'fetch', async (endpoint, options) => {
    assert.equal(endpoint.href, 'https://example.openai.azure.com/openai/v1/chat/completions');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers['api-key'], 'test-key');
    const request = JSON.parse(options.body);
    assert.equal(request.model, settings.AZURE_OPENAI_DEPLOYMENT);
    assert.deepEqual(request.messages.at(-1), { role: 'user', content: 'Where is my order?' });
    assert.equal(request.response_format.json_schema.name, 'ticket_triage');
    assert.equal(request.response_format.json_schema.strict, true);
    return reply();
  });

  assert.deepEqual(await classifyComplaint(' Where is my order? '), expected);
  reply = () => new Response('private provider context', { status: 429 });
  await assert.rejects(classifyComplaint('Where is my order?'), {
    status: 429,
    message: 'Azure returned HTTP 429.',
  });
  reply = () => new Response('private invalid json', { status: 200 });
  await assert.rejects(classifyComplaint('Where is my order?'), {
    message: 'Azure returned an invalid response.',
  });
  reply = () => Response.json({ choices: [{ message: { content: 'private malformed context' } }] });
  await assert.rejects(classifyComplaint('Where is my order?'), {
    message: 'Azure returned malformed structured JSON.',
  });
  reply = () => azureReply({ ...expected, priority: 'unrecognized' });
  await assert.rejects(classifyComplaint('Where is my order?'), /invalid triage result/);
  reply = () => ({
    ok: true,
    status: 200,
    async json() {
      throw new DOMException('Body read timed out', 'TimeoutError');
    },
  });
  await assert.rejects(classifyComplaint('Where is my order?'), { name: 'TimeoutError' });
  reply = () => { throw new DOMException('Request timed out', 'TimeoutError'); };
  await assert.rejects(classifyComplaint('Where is my order?'), { name: 'TimeoutError' });

  process.env.AZURE_OPENAI_BASE_URL = 'https://example.com/openai/v1/';
  const previousCalls = mockedFetch.mock.callCount();
  await assert.rejects(classifyComplaint('Where is my order?'), /Azure resource base URL/);
  assert.equal(mockedFetch.mock.callCount(), previousCalls);
});
