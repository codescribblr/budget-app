const {test}=require('node:test');const assert=require('node:assert/strict');
const {createHandler}=require('./vercel-transition.cjs');
async function request(mode,url,method='GET',fetcher){const headers={};const res={setHeader:(k,v)=>headers[k.toLowerCase()]=v,end:b=>res.body=b};await createHandler(mode,fetcher)({url,method,headers:{cookie:'never-forward',authorization:'never-forward'}},res);return {...res,headers};}
test('maintenance has no budget API or successful mutation',async()=>{for(const [url,method]of [['/','GET'],['/api/transactions','GET'],['/api/cron/run-jobs','GET'],['/','POST']]){const r=await request('maintenance',url,method);assert.equal(r.statusCode,503);assert.equal(r.headers['cache-control'],'no-store, max-age=0');}});
test('redirect keeps deep links and query on the fixed canonical host',async()=>{const r=await request('redirect','/transactions?q=a%26b');assert.equal(r.statusCode,308);assert.equal(r.headers.location,'https://jarback.com/transactions?q=a%26b');assert.equal(r.headers['x-robots-tag'],undefined);});
test('protocol-relative path cannot choose a different host',async()=>{const r=await request('redirect','//attacker.example/path');assert.equal(new URL(r.headers.location).origin,'https://jarback.com');});
test('auth callback starts fresh sign-in without forwarding its code',async()=>{
  for (const path of ['/auth/callback', '/auth/callback/']) {
    const r = await request('redirect', path + '?code=private-code&next=/transactions');
    assert.equal(r.statusCode, 307);
    assert.equal(r.headers.location, 'https://jarback.com/login');
  }
});
test('old API and action requests never redirect or perform writes',async()=>{for(const [url,method]of [['/api','GET'],['/api/transactions','GET'],['/transactions','POST'],['/api/webhooks/stripe','POST']]){const r=await request('redirect',url,method);assert.equal(r.statusCode,503);assert.equal(r.headers.location,undefined);}});
test('version probe forwards no credentials and validates the public result',async()=>{let calls=0;const version={releaseId:'r-production-proof',commitSha:'a'.repeat(40),buildTime:new Date().toISOString(),buildTimestamp:Date.now()};const r=await request('redirect','/api/version','GET',async(url,init)=>{calls++;assert.equal(url,'https://jarback.com/api/version');assert.equal(init.headers,undefined);assert.equal(init.redirect,'error');return{ok:true,json:async()=>version};});assert.equal(calls,1);assert.equal(r.statusCode,200);assert.deepEqual(JSON.parse(r.body),version);const bad=await request('redirect','/api/version','GET',async()=>({ok:true,json:async()=>({secret:'unexpected'})}));assert.equal(bad.statusCode,503);assert.ok(!bad.body.includes('secret'));});
