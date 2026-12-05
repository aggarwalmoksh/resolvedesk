import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://policy-test.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
const { default: router } = await import('./src/routes/policyRoutes.js');
const policy_id = '11111111-1111-4111-8111-111111111111';
const intended = { policy_id, version: 0, audience: 'staff', title: 'Returns', body: 'Keep receipt', status: 'published' };

async function invoke(method, body) {
  const layer = router.stack.find(layer => layer.route?.methods[method]);
  const res = { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(payload) { this.payload = payload; } };
  await layer.route.stack[0].handle({ org: { id: 'workspace' }, body }, res, error => { throw error; });
  return res;
}

test('listing advances past a capped page with repeated revisions', async t => {
  const requests = [];
  const pages = [[{policy_id:'a',version:3},{policy_id:'a',version:2}], [{policy_id:'b',version:1}], []];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(new URL(url).searchParams);
    return Response.json(pages.shift());
  });
  const res = await invoke('get');
  assert.deepEqual(res.payload.data.map(p => p.version), [3,1]);
  assert.deepEqual(requests.map(p => p.get('policy_id')), [null,'gt.a','gt.b']);
  assert.ok(requests.every(p => p.get('org_id') === 'eq.workspace'));
});

test('a lost acknowledgement is replayed and a competing audience change is surfaced', async t => {
  let row = {...intended, version:1};
  t.mock.method(globalThis, 'fetch', async () => Response.json([row]));
  assert.deepEqual((await invoke('post', intended)).payload.data, row);
  row = {...row, audience:'customer'};
  const conflict = await invoke('post', intended);
  assert.equal(conflict.statusCode, 409);
  assert.deepEqual(conflict.payload.current, row);
});
