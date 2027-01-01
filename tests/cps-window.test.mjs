import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runDealJob, cellphonesWindow, fetchDealPages} from '../scripts/deal-feed-job.mjs';
import {dealRows, observedAt} from './fixtures/local-delta-sync.mjs';
globalThis.fetch = () => assert.fail('network forbidden');
const now = () => Date.parse(observedAt);
const domain = 'cellphones.com.vn';
const run = rows => runDealJob({domain,pagesOverride:[{rows,evidence:{observed_at:observedAt}}]}, {now});
test('only known starts, never coerce bad config',()=>{
 for(const n of [1,21,41,61,81,101,121])assert.equal(cellphonesWindow(String(n)),n);
 assert.equal(cellphonesWindow(undefined),1);
 for(const bad of ['0','01','1e0','141','-19','41.1','21 ','1\n',21,null]) assert.throws(()=>cellphonesWindow(bad),/WINDOW_INVALID/);
});
test('candidate uses the feed window even over an hour boundary',async()=>{
 const workflow=await readFile(new URL('../.github/workflows/vong-du-lieu-cloud.yml',import.meta.url),'utf8');
 assert.ok(workflow.includes('echo "JAYT_CPS_START_PAGE=$cps" >> "$GITHUB_ENV"'));
 const code=await readFile(new URL('../scripts/cloud-feed-jobs.mjs',import.meta.url),'utf8');
 assert.ok(code.includes("domain: 'cellphones.com.vn', envFile, startPage: cellphonesWindow(env.JAYT_CPS_START_PAGE)"));
 const calls=[];
 try {await fetchDealPages('test',{domain,now,maxPages:1,startPage:cellphonesWindow('21'),fetchImpl:async u=>{calls.push(new URL(u).searchParams.get('page'));return new Response('',{status:403})}})}
 catch(e){assert.match(e.message,/DEAL_SOURCE_FORBIDDEN_403/)}
 assert.deepEqual(calls,['21']);
});
test('no selection reports aggregate reasons, excluding identifiers or raw links',async()=>{
 const rows=dealRows(3);rows[0].aff_link='not-a-url-secret';rows[1].update_time='07-10-2026';rows[2]=rows[1];
 const r=await run(rows);
 assert.equal(r.status,'HELD');assert.equal(r.reason,'DEAL_NO_SELECTION');assert.equal(r.records,0);
 assert.equal(r.selection_stage,'SOURCE_FILTER');assert.equal(r.total_rows,3);assert.equal(r.duplicates,1);
 assert.deepEqual(r.held_reasons,{AFFILIATE_LINK_INVALID:1,SOURCE_STALE:1});
 assert.doesNotMatch(JSON.stringify(r),/secret|offline-fixture/);
});
test('inactive discount is still eligible as a reference, never a deal',async()=>{
 const [row]=dealRows(1);row.status_discount=0;row.discount=row.price;row.discount_rate=0;
 const ok=await run([row]);assert.equal(ok.status,'DRY_RUN');assert.equal(ok.records,0);assert.equal(ok.reference_records,1);
 const bad=await run([{...row,update_time:'07-10-2026'}]);assert.equal(bad.status,'HELD');assert.deepEqual(bad.reference_held_reasons,{SOURCE_STALE:1});
});
