import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyComplaint, readDecision } from './src/ai/jevTriage.js';

test('one server-side Jev request retains both complete class distributions', async t => {
  process.env.AI_GATEWAY_API_KEY='fixture';
  const decision = (probabilities,choice) => ({type:'choice',probabilities,choice,confidence:0.83});
  const priority=decision({low:0.1,medium:0.2,high:0.6,urgent:0.1},'high');
  const category=decision({product:0,delivery:0.9,billing:0.05,service:0.05,other:0},'delivery');
  const call=t.mock.method(globalThis,'fetch',async(url,opts) => {
    assert.equal(url,'https://ai-gateway.vercel.sh/typesafe/v1/systemone');
    assert.equal(opts.headers.Authorization,'Bearer fixture');
    const {model,questions,state}=JSON.parse(opts.body);
    assert.equal(model,'typesafe-ai/jev');
    assert.equal(state,'Parcel missing');
    assert.deepEqual(Object.keys(questions.category.criteria),Object.keys(category.probabilities));
    assert.deepEqual(Object.keys(questions.priority.criteria),Object.keys(priority.probabilities));
    return Response.json({model:'jev-test',answers:{category,priority}});
  });
  const result=await classifyComplaint('Parcel missing');
  assert.equal(call.mock.callCount(),1);
  assert.equal(result.priority,'high');
  assert.deepEqual(result.scores.category.probabilities,category.probabilities);
  assert.throws(()=>readDecision({...priority, probabilities:{high:1}},Object.keys(priority.probabilities)));
});

test('triage defaults to Azure and Laya uses its own Gateway model', async t => {
  const { triageProvider } = await import('./src/ai/triageProvider.js');
  assert.equal(triageProvider({}).name, 'azure');
  assert.equal(triageProvider({AI_TRIAGE_PROVIDER:'laya'}).configured, false);
  assert.throws(() => triageProvider({AI_TRIAGE_PROVIDER:'unknown'}), /Unknown/);
  const previous = process.env.AI_GATEWAY_API_KEY;
  process.env.AI_GATEWAY_API_KEY = 'fixture';
  t.after(() => {
    if (previous === undefined) delete process.env.AI_GATEWAY_API_KEY;
    else process.env.AI_GATEWAY_API_KEY = previous;
  });
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    assert.equal(JSON.parse(options.body).model, 'convaiinnovations/laya');
    return new Response('', {status: 429});
  });
  await assert.rejects(triageProvider({AI_TRIAGE_PROVIDER:'laya'}).classify('late delivery'), {status:429});
});
