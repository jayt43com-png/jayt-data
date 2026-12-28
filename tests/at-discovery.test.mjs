import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {scanDomain} from '../scripts/at-full-scan.mjs';
import {extractVariant} from '../scripts/gtin-mpn-radar.mjs';
import {discovery} from '../scripts/at-discovery.mjs';
test('Không có mức giảm vẫn được đối chiếu, không tiết lộ liên kết hoặc báo giá',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'at-discovery-'));
 const files=[];
 t.after(()=>{for(const f of files)unlinkSync(f);rmdirSync(dir)});
 for(const domain of ['shopee.vn','tiki.vn','lazada.vn','cellphones.com.vn','tiktok.com']){
  const data=[{name:'Logitech B100 màu đen',product_id:'x1',url:'https://invalid.local/',price:80000,discount:0,aff_link:'none'}];
  const result=await scanDomain({domain,token:'test',pauseMs:0,toPage:1,fetchImpl:async()=>Response.json({data,total:1})});
  assert.deepEqual(result.identities,[['x1',data[0].name]]);
  assert.equal(result.items.length,0);
  const file=join(dir,domain+(domain==='tiktok.com'?'':'-b0')+'.json');
  writeFileSync(file,JSON.stringify(result));files.push(file);
 }
 const out=discovery(dir);
 assert.equal(out.unique,5);assert.equal(out.allFiveKeys,1);
 assert.equal(out.review[0].sameVariantHint,true);
 assert.doesNotMatch(JSON.stringify(out),/80000|https:|aff_link/);
});
test('Màu tiếng Việt giữ đúng ranh giới',()=>{
 assert.equal(extractVariant({name:'B100 đen'}).variantKey,'c:đen');
 assert.notEqual(extractVariant({name:'B100 đỏ'}).variantKey,extractVariant({name:'B100 đen'}).variantKey);
});
