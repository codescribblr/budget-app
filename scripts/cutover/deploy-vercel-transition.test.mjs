import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preflight, packageRedirect } from './deploy-vercel-transition.mjs';

const env = {
  VERCEL_PROJECT_ID: 'prj_dQWPLSBz8NQBAbIupqMbDscPRqeU', VERCEL_TOKEN: 'test',
  VERCEL_ORG_ID: 'team_test', GITHUB_SHA: 'a'.repeat(40),
};
function metadata(change = {}) {
  return async (input, options) => {
    const url = new URL(input);
    assert.equal(options.redirect, 'error');
    if (url.hostname === 'jarback.com') {
      assert.equal(options.headers, undefined);
      assert.equal(url.pathname, '/api/health/ready');
      return Response.json({ status: 'ready', commitSha: env.GITHUB_SHA, releaseId: 'release', ...change.health });
    }
    assert.equal(url.origin, 'https://api.vercel.com');
    assert.equal(url.searchParams.get('teamId'), env.VERCEL_ORG_ID);
    assert.equal(options.headers.Authorization, 'Bearer test');
    if (url.pathname.endsWith('/domains')) return Response.json({ domains: [{ name: 'budget-app-one-lime.vercel.app' }], ...change.domains });
    if (url.pathname === '/v1/env') return Response.json({ envs: [], ...change.shared });
    if (url.pathname.endsWith('/env')) {
      assert.equal(url.searchParams.get('decrypt'), 'false');
      return Response.json({ envs: [{ target: ['preview'] }], ...change.vars });
    }
    return Response.json({
      id: env.VERCEL_PROJECT_ID, accountId: env.VERCEL_ORG_ID,
      crons: { definitions: [] }, ssoProtection: { deploymentType: 'all_except_custom_domains' },
      ...change.details,
    });
  };
}

test('publishing requires the exact retired project, no production secrets or jobs and a ready release', async () => {
  assert.equal(await preflight(env, metadata()), 'release');
  await assert.rejects(preflight({ ...env, VERCEL_PROJECT_ID: 'other' }, metadata()));
  for (const change of [
    { details: { accountId: 'team_other' } }, { details: { ssoProtection: null } },
    { details: { crons: { definitions: [{}] } } }, { domains: { domains: [{ name: 'other.test' }] } },
    { vars: { envs: [{ target: ['production'] }] } }, { shared: { envs: [{}] } },
    { health: { commitSha: 'other' } }, { health: { status: 'not_ready' } },
  ]) await assert.rejects(preflight(env, metadata(change)));
});

test('prebuilt deployment contains just the redirect with no cron or application code', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jarback-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await packageRedirect(dir, env.VERCEL_ORG_ID);
  const output = join(dir, '.vercel/output');
  assert.deepEqual(JSON.parse(await readFile(join(output, 'config.json'), 'utf8')).crons, []);
  assert.deepEqual(await readdir(join(output, 'functions')), ['transition.func']);
  const func = join(output, 'functions/transition.func');
  assert.deepEqual((await readdir(func)).sort(), ['.vc-config.json', 'index.cjs', 'transition-mode.json']);
  assert.equal(JSON.parse(await readFile(join(func, 'transition-mode.json'), 'utf8')).mode, 'redirect');
  assert.match(await readFile(join(func, 'index.cjs'), 'utf8'), /https:\/\/jarback\.com/);
});
