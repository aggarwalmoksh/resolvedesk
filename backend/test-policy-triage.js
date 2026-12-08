import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyComplaint, readDecision } from './src/ai/jevTriage.js';
import { hybridSearch } from './src/ai/policyRetrieval.js';
import { buildAssistNote } from './src/ai/refundReview.js';

test('one server-side Jev request retains both complete class distributions', async t => {
  process.env.TYPESAFE_API_KEY='fixture';
  const decision = (probabilities,choice) => ({type:'choice',probabilities,choice,confidence:0.83});
  const priority=decision({low:0.1,medium:0.2,high:0.6,urgent:0.1},'high');
  const category=decision({product:0,delivery:0.9,billing:0.05,service:0.05,other:0},'delivery');
  const call=t.mock.method(globalThis,'fetch',async(url,opts) => {
    assert.equal(url,'https://api.typesafe.ai/v1/systemone');
    assert.equal(opts.headers.Authorization,'Bearer fixture');
    const {questions,state}=JSON.parse(opts.body);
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

test('retrieval preserves original multilingual query and tenant, abstains on fabricated indices', async () => {
  const query='5 din baad refund milega?';
  const infer=async ({schemaName}) => schemaName==='policy_query' ? {english:'refund after 5 days'} : {indices:[8]};
  const db={rpc:async (_,args) => {
    assert.equal(args.p_org,'tenant-a');
    assert.equal(args.p_audience,'customer');
    assert.ok(args.p_query.includes(query) && args.p_query.includes('5 days'));
    return {data:[{excerpt:'Returns within five days.'}]};
  }};
  assert.deepEqual(await hybridSearch({orgId:'tenant-a',audience:'customer',query},{infer,db,vectors:async()=>[]}),[]);
});

test('an invalid generation citation yields a private human handoff', async () => {
  const note=await buildAssistNote({orgId:'a',latest:'refund',refund:true,history:[]},{
    search:async()=>[{title:'Returns',excerpt:'Review first.',version:1,section:'Chunk 1'}],
    infer:async()=>({summary:'Approved!',evidence:'Claim',missing:'None',recommendation:'approve',citations:[4]}),
  });
  assert.match(note,/Human review required/);
  assert.doesNotMatch(note,/Approved!/);
});
