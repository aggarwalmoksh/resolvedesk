import assert from 'node:assert/strict';
import test from 'node:test';
import { hybridSearch, indexingOrgs } from './src/ai/policyRetrieval.js';
import { buildAssistNote } from './src/ai/refundReview.js';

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

test('reranking outage preserves the first four database-ranked passages', async () => {
  const data = Array.from({length: 6}, (_, i) => ({ title: String(i), excerpt: 'policy' }));
  const infer = async () => { throw new Error('unavailable'); };
  const result = await hybridSearch({orgId:'a', audience:'customer', query:'refund'}, {
    infer, db: {rpc: async () => ({data})}, vectors: async () => [],
  });
  assert.deepEqual(result, data.slice(0, 4));
});

test('indexing requires explicit overlapping workspace approval', t => {
  const keys = ['AI_POLICY_HYBRID_ENABLED','AI_ENABLED_WORKSPACE_IDS','AI_POLICY_INDEX_WORKSPACE_IDS'];
  const original = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, i) => {
    if (original[i] === undefined) delete process.env[key];
    else process.env[key] = original[i];
  }));
  process.env.AI_POLICY_HYBRID_ENABLED = 'true';
  process.env.AI_ENABLED_WORKSPACE_IDS = 'a,b';
  delete process.env.AI_POLICY_INDEX_WORKSPACE_IDS;
  assert.deepEqual(indexingOrgs(), []);
  process.env.AI_POLICY_INDEX_WORKSPACE_IDS = 'b,c';
  assert.deepEqual(indexingOrgs(), ['b']);
});

test('local retrieval embeds the rewrite, reranks children and returns distinct cited parents', async t => {
  const previous = process.env.AI_POLICY_MODEL_PROVIDER;
  process.env.AI_POLICY_MODEL_PROVIDER = 'local';
  t.after(() => {
    if (previous === undefined) delete process.env.AI_POLICY_MODEL_PROVIDER;
    else process.env.AI_POLICY_MODEL_PROVIDER = previous;
  });
  const candidates = [1, 2, 3, 4, 5, 5].map((n, i) => ({
    policyId: 'p', version: 2, section: 'Chunk ' + n, excerpt: 'Parent ' + n, child: 'Child ' + i,
  }));
  const result = await hybridSearch({orgId:'tenant-a', audience:'customer', query:'wapas kab?'}, {
    infer: async () => ({english:'return deadline'}),
    vectors: async ([text], query) => {
      assert.equal(text, 'return deadline');
      assert.equal(query, true);
      return [Array(384).fill(1)];
    },
    db: {rpc: async (name,args) => {
      assert.equal(name,'search_policy_children');
      assert.equal(args.p_org,'tenant-a');
      assert.equal(args.p_model,'Xenova/bge-small-en-v1.5');
      assert.equal(JSON.parse(args.p_embedding).length,384);
      return {data:candidates};
    }},
    rerank: async (_, rows) => rows.toReversed(),
  });
  assert.deepEqual(result.map(row => row.excerpt), ['Parent 5','Parent 4','Parent 3','Parent 2']);
  assert.ok(result.every(row => !('child' in row)));
});
