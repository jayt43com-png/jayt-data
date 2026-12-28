import test from 'node:test';
import assert from 'node:assert/strict';
import {allPages,summary} from '../scripts/at-inventory.mjs';
const wait=async()=>{};
const get=pages=>async u=>Response.json(pages[Number(new URL(u).searchParams.get('page'))-1]);
test('paginated campaigns, active offers and overlap',async()=>{
 const a={id:'1',merchant:'a',status:1,approval:'successful'};
 const b={id:'2',merchant:'b',status:0,approval:'successful'};
 const campaigns=await allPages('campaigns','fixture',get([{data:[a],total_page:2},{data:[b],total_page:2}]),wait);
 const offers=await allPages('offers','fixture',get([{data:[a]},{data:[a,b]},{data:[]}]),wait);
 assert.equal(offers.length,2);assert.equal(summary(campaigns,offers).merchantMatched,1);
});
test('incomplete responses never replace previous inventory',async()=>{
 await assert.rejects(allPages('offers','fixture',get([{data:[{id:'1'}]},{data:[{id:'1'}]}]),wait),/REPEAT/);
 await assert.rejects(allPages('offers','fixture',async()=>new Response(null,{status:429}),wait),/429/);
 await assert.rejects(allPages('offers','fixture',get([{}]),wait),/FORMAT/);
});

test('unknown benefit and ordinary checkout price are not a discount',async()=>{
 const {inferPromoType}=await import('../scripts/at-campaigns-promos-job.mjs');
 assert.equal(inferPromoType('Highlands Redeem Zalo'),null);
 assert.equal(inferPromoType('Đơn 30000đ'),null);
 assert.equal(inferPromoType('Giảm 20K'), 'vnd');
});
