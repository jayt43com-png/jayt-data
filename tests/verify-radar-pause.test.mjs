import test from 'node:test';
import assert from 'node:assert/strict';
import {runCheck,logFields} from '../scripts/verify-radar.mjs';
import {REPORT} from '../lib/radar-doi-chieu.mjs';

const now=Date.parse('2026-12-29T00:00:00Z'),hour=3600000;
function fixture(prev){
 let calls=0;
 const db={prepare(){return {bind:()=>({all:async()=>{
   if(++calls>1)throw Error('entered-recheck');
   return {results:[{monitor:REPORT,details:JSON.stringify(prev)}]};
 }})}}};
 return {run:()=>runCheck(db,()=>now),calls:()=>calls};
}
test('deduplicated allowlist only, timestamps from previous report, no extra reads',async()=>{
 const at=now-hour;
 const f=fixture({at,held:{'private-user':'c-http-429',b:'c-http-429',c:'api-http-403',d:'t-http-403',e:'t-http-429',f:'http-403',g:'https://private.invalid/token-http-429',h:'route',i:'api-http-502'}});
 const result=logFields(await f.run());
 assert.deepEqual(result,{paused:true,pause:{stage:'initial',codes:['api-http-403','c-http-429','http-403','t-http-429'],observedAt:'2026-12-28T23:00:00.000Z',retryAt:'2026-12-29T01:00:00.000Z'}});
 assert.equal(f.calls(),1);
 assert.doesNotMatch(JSON.stringify(result),/private|token|route|502|t-http-403/);
});
test('exact 2h boundary, older, future and malformed clock preserve original recheck path',async()=>{
 for(const at of [now-2*hour,now-2*hour-1,now+1,'invalid',null,undefined]){
  const f=fixture({at,held:{p:'api-http-429'}});
  await assert.rejects(f.run,/entered-recheck/);
  assert.equal(f.calls(),2);
 }
});
test('same millisecond, one ms left, numeric string and UTC date rollover',async()=>{
 for(const at of [now,now-2*hour+1,String(now-60000)]){
  const result=await fixture({at,held:{a:'c-http-403'}}).run();
  assert.equal(result.paused,true);
  assert.equal(Date.parse(result.pause.retryAt),Number(at)+2*hour);
  assert.equal(Date.parse(result.pause.observedAt),Number(at));
 }
});
test('exemption t-http-403 and nonblocking HTTP errors keep original behavior',async()=>{
 for(const code of ['t-http-403','c-http-404','api-http-500','timeout']){
  const f=fixture({at:now,held:{p:code}});
  await assert.rejects(f.run,/entered-recheck/);
 }
});
test('legacy suffix still pauses but never leaks data or guesses source or invalid date',async()=>{
 const r=await fixture({at:[now],held:{p:'https://private.invalid/email-http-403'}}).run();
 assert.deepEqual(logFields(r),{paused:true,pause:{stage:'initial',codes:[],observedAt:null,retryAt:null}});
});
test('reuse takes priority before 120 seconds, exactly 120 seconds reaches the gate',async()=>{
 const prev={items:[{}],held:{a:'api-http-429'}};
 const result=await fixture({...prev,at:now-119999}).run();
 assert.deepEqual(result,{reused:1});
 assert.deepEqual(JSON.parse(JSON.stringify(logFields(result))),{reused:1});
 assert.equal((await fixture({...prev,at:now-120000}).run()).paused,true);
});
