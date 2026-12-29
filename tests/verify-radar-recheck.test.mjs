import test from 'node:test';
import assert from 'node:assert/strict';
import {runCheck,logFields} from '../scripts/verify-radar.mjs';
import {refreshRadar} from '../lib/radar-cong-bo.mjs';
import {REPORT} from '../lib/radar-doi-chieu.mjs';
const now=Date.parse('2026-12-29T00:00:00Z');
test('concurrent report between checks uses second read without additional D1 or network calls',async()=>{
 let calls=0;
 const db={prepare(){return {bind:()=>({all:async()=>{
  const current=++calls===1?{at:now-10,held:{x:'t-http-403'}}:{at:now-1234,held:{'private-user':'api-http-429'}};
  return {results:[{monitor:REPORT,details:JSON.stringify(current)}]};
 }})}}};
 const r=logFields(await runCheck(db,()=>now));
 assert.equal(calls,2);
 assert.deepEqual(r,{paused:true,pause:{stage:'recheck',codes:['api-http-429'],observedAt:new Date(now-1234).toISOString(),retryAt:new Date(now-1234+7200000).toISOString()}});
 assert.deepEqual(await refreshRadar(db,{},()=>now),{paused:true});
 assert.equal(calls,3);
 assert.deepEqual(await refreshRadar(db,{Tiki:now+1},()=>now),{paused:true});
 assert.equal(calls,3);
});
