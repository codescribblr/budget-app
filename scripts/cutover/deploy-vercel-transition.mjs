// A separate, manual release of the old bookmark handler. Never build the app on Vercel.
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const project = 'prj_dQWPLSBz8NQBAbIupqMbDscPRqeU';
const aliases = ['budget-app-one-lime.vercel.app', 'budget-app-omega-bice.vercel.app'];
const origin = 'https://jarback.com';
class CheckFailed extends Error {}
function check(ok, message) {
  if (!ok) throw new CheckFailed(message);
}

export async function preflight(env, fetcher = fetch) {
  check(env.VERCEL_PROJECT_ID === project && env.VERCEL_ORG_ID?.startsWith('team_') && env.VERCEL_TOKEN,
    'Missing Vercel credentials or unexpected project.');
  async function get(path, params = {}) {
    const url = new URL('https://api.vercel.com' + path);
    url.search = new URLSearchParams({ ...params, teamId: env.VERCEL_ORG_ID });
    const response = await fetcher(url, {
      redirect: 'error', headers: { Authorization: 'Bearer ' + env.VERCEL_TOKEN },
      signal: AbortSignal.timeout(15_000),
    });
    check(response.ok, `Vercel metadata request failed (HTTP ${response.status}).`);
    return response.json();
  }
  const details = await get('/v9/projects/' + project);
  check(details.id === project && details.accountId === env.VERCEL_ORG_ID &&
    details.ssoProtection?.deploymentType === 'all_except_custom_domains' &&
    !Object.keys(details.protectionBypass ?? {}).length && details.crons?.definitions?.length === 0,
    'Project, deployment protection or scheduler changed. Review before publishing.');
  const domains = await get('/v9/projects/' + project + '/domains');
  check(!domains.pagination?.next && Array.isArray(domains.domains) && domains.domains.length === aliases.length &&
    aliases.every(alias => domains.domains.some(domain => domain.name === alias &&
      !domain.gitBranch && !domain.redirect && !domain.customEnvironmentId)),
    'Unexpected Vercel production domains.');
  const vars = await get('/v10/projects/' + project + '/env', { decrypt: 'false' });
  const shared = await get('/v1/env', { projectId: project });
  const linked = Array.isArray(shared) ? shared : shared.envs ?? shared.data;
  check(!vars.pagination?.next && Array.isArray(vars.envs) && vars.envs.every(v =>
    (Array.isArray(v.target) || typeof v.target === 'string') && !v.target.includes('production')) &&
    !shared.pagination?.next && Array.isArray(linked) && linked.length === 0,
    'The redirect must have no production or shared environment variables.');
  const ready = await fetcher(origin + '/api/health/ready', {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000),
  });
  const health = ready.ok && await ready.json();
  check(health.status === 'ready' && health.releaseId && !health.mode && health.commitSha === env.GITHUB_SHA,
    'Wait until jarback.com serves the selected main commit.');
  return health.releaseId;
}

export async function packageRedirect(dir, orgId) {
  const output = join(dir, '.vercel/output');
  const func = join(output, 'functions/transition.func');
  const json = (path, data) => writeFile(path, JSON.stringify(data));
  await mkdir(func, { recursive: true });
  await json(join(dir, '.vercel/project.json'), { projectId: project, orgId });
  await json(join(dir, 'vercel.json'), { version: 2, crons: [], git: { deploymentEnabled: false } });
  await json(join(output, 'config.json'), { version: 3, routes: [{ src: '/.*', dest: '/transition' }], crons: [] });
  await json(join(func, '.vc-config.json'), {
    runtime: 'nodejs22.x', handler: 'index.cjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 10,
  });
  await copyFile(new URL('./vercel-transition.cjs', import.meta.url), join(func, 'index.cjs'));
  await json(join(func, 'transition-mode.json'), { mode: 'redirect' });
}

export async function checkRedirects(fetcher = fetch) {
  const checks = await Promise.all(aliases.map(async alias => {
    const response = await fetcher('https://' + alias + '/transactions?probe=1', {
      redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    const url = new URL(response.headers.get('location') || '/', 'https://' + alias);
    return response.status === 308 && response.headers.get('x-budget-transition') === 'redirect' &&
      url.origin === origin && url.pathname === '/transactions' && url.searchParams.get('probe') === '1';
  }));
  return checks.every(Boolean);
}

async function main(env) {
  const release = await preflight(env);
  const dir = await mkdtemp(join(tmpdir(), 'jarback-redirect-'));
  try {
    await packageRedirect(dir, env.VERCEL_ORG_ID);
    const result = spawnSync('npx', [
      '--yes', 'vercel@65.14.0', 'deploy', '--prebuilt', '--prod', '--yes', '--token', env.VERCEL_TOKEN,
    ], { cwd: dir, timeout: 300_000, stdio: 'ignore' });
    check(result.status === 0, 'Vercel redirect deployment failed. Check the project deployment log.');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  // During alias propagation both the old and new handlers set X-Budget-Transition.
  // Check the actual destination before considering the release live.
  for (let n = 0; n < 18; n++) {
    if (await checkRedirects()) {
      check(await preflight(env) === release, 'Production changed during verification.');
      console.log('Verified both direct Jarback redirects, no production variables and no Vercel scheduler.');
      return;
    }
    await sleep(5000);
  }
  throw new CheckFailed('One or both legacy hostnames did not serve the expected direct redirect.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch(error => {
    console.error(error instanceof CheckFailed ? error.message : 'Redirect deployment stopped. Sensitive details withheld.');
    process.exitCode = 1;
  });
}
