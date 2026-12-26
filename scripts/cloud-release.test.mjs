import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('./cloud-release.mjs',import.meta.url));
test('workflow reports failure before an artifact or build snapshot exists',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'cloud-ci-report-'));
 try{
  const fixture=join(dir,'transport.mjs'),output=join(dir,'request.json');
  await writeFile(fixture,`import {writeFileSync} from 'node:fs';globalThis.fetch=async(url,options)=>{writeFileSync(process.env.TEST_OUTPUT,JSON.stringify({url,options}));return new Response(JSON.stringify({recorded:true}),{status:200,headers:{'Content-Type':'application/json'}})};`);
  const env={...process.env,CLOUD_PANEL_URL:'https://panel.example',CLOUD_PANEL_APP_ID:'20',CLOUD_PANEL_DEPLOY_TOKEN:'synthetic-only',GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'2',GITHUB_SHA:'a'.repeat(40),GITHUB_REPOSITORY:'owner/repo',TEST_OUTPUT:output};
  const result=spawnSync(process.execPath,['--import',fixture,script,'ci-report','failure'],{cwd:dir,env,encoding:'utf8'});assert.equal(result.status,0,result.stderr);
  const request=JSON.parse(await readFile(output,'utf8'));assert.equal(request.url,'https://panel.example/api/ci/apps/20/builds');assert.equal(request.options.method,'POST');assert.deepEqual(JSON.parse(request.options.body),{runId:'123',attempt:'2',commitSha:'a'.repeat(40),runUrl:'https://github.com/owner/repo/actions/runs/123',status:'failure'});
  assert.ok(!result.stdout.includes('synthetic-only'));
  const invalid=spawnSync(process.execPath,['--import',fixture,script,'ci-report','passed'],{cwd:dir,env,encoding:'utf8'});assert.equal(invalid.status,1);
 }finally{await rm(dir,{recursive:true,force:true})}
});

test('cleanup is limited to its own candidate that never started', async(t)=>{
 const state={id:'r-123-2-aaaaaaaaaaaa',ciRunId:'123',idempotencyKey:'123:2',commitSha:'a'.repeat(40),artifactSHA:'b'.repeat(64),envRevision:'revision-1'};
 const release={...state,artifactSha256:state.artifactSHA,status:'uploading',migrationGate:''};
 const cases=[
  {name:'untouched upload is aborted',release,post:true},
  {name:'staged candidate is aborted after a later step fails',release:{...release,status:'staged',taskId:5},post:true},
  {name:'staged candidate with a migration gate is preserved',release:{...release,status:'staged',migrationGate:'completed'}},
  ...['staging','checking','ready','promoting','active_pending_finalize','active','superseded','failed','recovery_required','finalization_failed','aborted'].map(status=>({name:status+' is preserved',release:{...release,status}})),
  {name:'unexpected task is preserved',release:{...release,taskId:5}},
  {name:'migration gate is preserved',release:{...release,migrationGate:'completed'}},
  {name:'another run is rejected',release:{...release,ciRunId:'124'},exit:1},
  {name:'another attempt is rejected',release:{...release,idempotencyKey:'123:1'},exit:1},
  {name:'another artifact is rejected',release:{...release,artifactSha256:'c'.repeat(64)},exit:1},
  {name:'another environment revision is rejected',release:{...release,envRevision:'revision-2'},exit:1},
  {name:'another workflow state is rejected before request',release,state:{...state,idempotencyKey:'123:1'},exit:1,noFetch:true},
  {name:'unreserved release needs no cleanup',release,http:404},
  {name:'authorization failure never changes state',release,http:401,exit:1},
  {name:'missing artifact state needs no cleanup',release,missingState:true,noFetch:true},
 ];
 for(const c of cases)await t.test(c.name,async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cloud-upload-cleanup-'));
  try{
   const transport=join(dir,'transport.mjs'),output=join(dir,'requests.json');
   await writeFile(transport,`import {writeFileSync} from 'node:fs';const calls=[];let aborted=false;globalThis.fetch=async(url,options)=>{calls.push({url,method:options.method});writeFileSync(process.env.TEST_OUTPUT,JSON.stringify(calls));if(options.method==='POST'){if(!url.endsWith('/abort'))throw Error('Unexpected mutation');aborted=true;return Response.json({taskId:1})}return Response.json({...JSON.parse(process.env.TEST_RELEASE),...(aborted?{status:'aborted'}:{})},{status:Number(process.env.TEST_HTTP)||200})};`);
   if(!c.missingState)await writeFile(join(dir,'.cloud-release.json'),JSON.stringify(c.state||state));
   const env={...process.env,CLOUD_PANEL_URL:'https://panel.example',CLOUD_PANEL_APP_ID:'20',CLOUD_PANEL_DEPLOY_TOKEN:'synthetic-only',GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'2',GITHUB_SHA:state.commitSha,TEST_OUTPUT:output,TEST_RELEASE:JSON.stringify(c.release),TEST_HTTP:String(c.http||200)};
   const result=spawnSync(process.execPath,['--import',transport,script,'cleanup-unstarted'],{cwd:dir,env,encoding:'utf8',timeout:10000});
   assert.equal(result.status,c.exit||0,result.stderr);
   const calls=JSON.parse(await readFile(output,'utf8').catch(e=>{if(e.code==='ENOENT')return '[]';throw e}));
   assert.equal(calls.filter(r=>r.method==='POST').length,c.post?1:0);
   if(c.noFetch)assert.equal(calls.length,0);
   if(c.post){assert.equal(calls.length,3);assert.match(result.stdout,/: aborted/)}
   assert.ok(!result.stdout.includes('synthetic-only'));
  }finally{await rm(dir,{recursive:true,force:true})}
 });
});

test('a rejected reservation shows the panel\'s reason', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cloud-reserve-'));
  try {
    await writeFile(join(dir, '.cloud-release.json'), JSON.stringify({id: 'release-test123'}));
    const fixture = join(dir, 'transport.mjs');
    await writeFile(fixture, `globalThis.fetch = async () => new Response(
      'release release-earlier is still staged: synthetic-secret', {status: 409});`);
    const env = {...process.env, CLOUD_PANEL_URL: 'https://panel.example',
      CLOUD_PANEL_APP_ID: '19', CLOUD_PANEL_DEPLOY_TOKEN: 'synthetic-secret'};
    const result = spawnSync(process.execPath, ['--import', fixture, script, 'stage'], {cwd: dir, env, encoding: 'utf8'});
    assert.equal(result.status, 1);
    assert.match(result.stderr, /HTTP 409\): release release-earlier is still staged: \[redacted\]/);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('promotion diagnostics and bounded retry', async (t) => {
  const id = 'release-test123';
  const cases = [
    { name: '400 with a legacy reason', status: 400, plain: true, calls: ['POST'], exit: 1 },
    { name: '409 with a gate reason', status: 409, calls: ['POST'], exit: 1 },
    { name: '503 before queueing', status: 503, state: 'ready', calls: ['POST', 'GET', 'POST', 'GET'] },
    { name: 'lost acceptance response', network: true, state: 'promoting', calls: ['POST', 'GET', 'GET'] },
    { name: 'recovery required', status: 502, state: 'recovery_required', calls: ['POST', 'GET'], exit: 1 },
    { name: 'second rejection stops retries', status: 503, state: 'ready', twice: true, calls: ['POST', 'GET', 'POST', 'GET'], exit: 1 },
  ];
  for (const scenario of cases) await t.test(scenario.name, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cloud-promote-'));
    try {
      await writeFile(join(dir, '.cloud-release.json'), JSON.stringify({id}));
      const fixture = join(dir, 'transport.mjs');
      await writeFile(fixture, `
        import { appendFileSync } from 'node:fs';
        const scenario = JSON.parse(process.env.SCENARIO);
        let posts = 0, reads = 0;
        globalThis.setTimeout = (done) => queueMicrotask(done);
        globalThis.fetch = async (url, options) => {
          appendFileSync('calls', options.method + '\\n');
          if (options.method === 'GET') return Response.json({
            id: 'release-test123', status: ++reads === 1 || scenario.twice ? scenario.state : 'active_pending_finalize'
          });
          if (++posts === 1 && scenario.network)
            throw new TypeError('fetch failed', {cause: {code: 'ECONNRESET'}});
          if (posts === 1 || scenario.twice) {
            const reason = 'test rejection: synthetic-secret';
            return scenario.plain ? new Response(reason, {status: scenario.status})
              : Response.json({reason}, {status: scenario.status});
          }
          return Response.json({taskId: 42});
        };
      `);
      const env = {...process.env, SCENARIO: JSON.stringify(scenario), CLOUD_PANEL_URL: 'https://panel.example',
        CLOUD_PANEL_APP_ID: '19', CLOUD_PANEL_DEPLOY_TOKEN: 'synthetic-secret'};
      const result = spawnSync(process.execPath, ['--import', fixture, script, 'promote'],
        {cwd: dir, env, encoding: 'utf8', timeout: 10000});
      assert.equal(result.status, scenario.exit || 0, result.stderr);
      assert.deepEqual((await readFile(join(dir, 'calls'), 'utf8')).trim().split('\n'), scenario.calls);
      if (!scenario.network) assert.match(result.stderr, /test rejection: \[redacted\]/);
      assert.ok(!result.stderr.includes('synthetic-secret'));
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
});
