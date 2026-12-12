import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate } from './plaid-webhooks';

const item = { account_id: 12, item_id: 'id', access_secret: 'sealed' };
const path = '/api/webhooks/plaid/12';
const old = 'https://everydollarbudget.app' + path;
const desired = 'https://jarback.com' + path;

function fixture(webhook: string | null, id = 'id', persist = true) {
  const calls: string[] = [];
  const open = async () => ({
    token: 'test',
    async call<T>(route: string, params: Record<string, unknown>): Promise<T> {
      calls.push(route);
      if (route === '/item/get') {
        assert.deepEqual(params, { access_token: 'test' });
        return { item: { item_id: id, webhook } } as T;
      }
      assert.equal(route, '/item/webhook/update');
      assert.deepEqual(params, { access_token: 'test', webhook: desired });
      if (persist) webhook = desired;
      return {} as T;
    },
  });
  const verify = async (url: string) => { assert.equal(url, desired); calls.push('probe'); };
  return { calls, open, verify };
}

test('read-only inventory reports old URLs without changing anything', async () => {
  const { open, verify, calls } = fixture(old);
  const report = await migrate([item], false, open, verify);
  assert.equal(report.pending, 1);
  assert.deepEqual(calls, ['/item/get']);
});

test('only a verified, matching legacy callback moves, and re-running skips it', async () => {
  for (const origin of ['https://everydollarbudget.app','https://budgetapp.jrwdev.com','https://budget-app-one-lime.vercel.app']) {
    const { open, verify, calls } = fixture(origin + path);
    const report = await migrate([item], true, open, verify);
    assert.equal(report.updated, 1);
    assert.equal((await migrate([item], true, open, verify)).current, 1);
    assert.deepEqual(calls, ['/item/get', 'probe', '/item/webhook/update', '/item/get', '/item/get']);
  }
});

test('foreign URL, wrong budget, missing callback or wrong identity never trigger writes', async () => {
  for (const url of [null, old + '?x=1', old + '3', 'https://example.org' + path]) {
    const { open, verify, calls } = fixture(url);
    assert.equal((await migrate([item], true, open, verify)).unexpected, 1);
    assert.deepEqual(calls, ['/item/get']);
  }
  const { open, verify, calls } = fixture(old, 'other');
  assert.equal((await migrate([item], true, open, verify)).failed, 1);
  assert.deepEqual(calls, ['/item/get']);
});

test('failed route check prevents a write and readback is required to count an update', async () => {
  const { open, verify, calls } = fixture(old, 'id', false);
  const skipped = await migrate([item], true, open, async () => { throw Error('unavailable'); });
  assert.equal(skipped.failed, 1);
  assert.deepEqual(calls, ['/item/get']);
  const unconfirmed = await migrate([item], true, open, verify);
  assert.equal(unconfirmed.failed, 1);
  assert.equal(unconfirmed.updated, 0);
  assert.deepEqual(calls.slice(1), ['/item/get', 'probe', '/item/webhook/update', '/item/get']);
});
