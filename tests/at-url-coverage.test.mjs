import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, unlinkSync, rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {urlCode, readCodes, supplementalTikTok} from '../scripts/at-url-coverage.mjs';
import {scanDomain} from '../scripts/at-full-scan.mjs';
import {discovery} from '../scripts/at-discovery.mjs';

const item='1731436387345861450', tt='https://shop.tiktok.com/view/product/'+item;
const sh='https://shopee.vn/product/4567/1234567';
function audit(file, data) {
 const dir=mkdtempSync(join(tmpdir(),'url-coverage-')), path=join(dir,file);
 writeFileSync(path,JSON.stringify(data));
 try { return discovery(dir).byPlatform; }
 finally {unlinkSync(path);rmdirSync(dir)}
}
test('classifies host, path, ID, missing and opaque IDs without rounding',()=>{
 assert.equal(urlCode('shopee.vn','322_1234567',sh+'?utm_content=probe'),'I');
 assert.equal(urlCode('Shopee','1234567','https://shopee.vn/name-i.4567.1234567'),'I');
 assert.equal(urlCode('Shopee','322_1234567','https://shopee.vn/?utm_content=probe'),'X');
 assert.equal(urlCode('Shopee','opaque',sh),'S');
 assert.equal(urlCode('TikTok',item,tt),'I');
 assert.equal(urlCode('TikTok','1731436387345861451',tt),'D');
 assert.equal(urlCode('TikTok',item,tt.replace('com','com.example')),'X');
 assert.equal(urlCode('TikTok',item,null),'M');
});
test('supplemental Shopee data counts URLs without storing links or promoting deals',async()=>{
 const data=[sh+'?secret=probe',null,'https://shopee.vn/',sh].map((url,i)=>({
  product_id:'322_'+(1234567+i),url,name:'Example product',aff_link:'secret link',price:80000,discount:55
 }));
 const result=await scanDomain({domain:'shopee.vn',token:'local',pauseMs:0,toPage:1,fetchImpl:async()=>Response.json({data,total:data.length})});
 assert.equal(result.identityUrlCodesV1,'IMXD');
 assert.doesNotMatch(JSON.stringify(result),/secret|80000|https:/);
 const stats=audit('shopee.vn-b1.json',result).Shopee;
 assert.equal(stats.validUrl,0);
 assert.deepEqual(stats.sourceUrl,{matchedItemId:1,shapeOnly:0,missing:1,invalid:1,idMismatch:1,unknown:0});
});
test('TikTok keeps only supplemental IDs and the last observed flag, in tuple order',()=>{
 const base={product_id:item,name:'Example',url:tt+'?secret=probe'};
 const side=supplementalTikTok([{...base,url:null},{...base,product_id:'exclude'},base],new Map([['exclude',true]]));
 assert.deepEqual(side,{identities:[[item,'Example']],identityUrlCodesV1:'I'});
 const stats=audit('tiktok.com.json',{...side,items:[{...base,domain:'TikTok',product_id:'1731436387345861451'}]}).TikTok;
 assert.equal(stats.sourceUrl.matchedItemId,1);
 assert.equal(stats.sourceUrl.idMismatch,1);
 assert.equal(stats.validUrl,1);
 assert.equal(stats.unique,2);
});
test('old and malformed flags remain unknown, duplicates count only once',()=>{
 for(const identityUrlCodesV1 of [undefined,'I','IZ',null]){
  const data={identityUrlCodesV1,identities:[[item,'Example'],[item,'Example']],items:[]};
  assert.equal(readCodes(data),'');
  const stats=audit('tiktok.com.json',data).TikTok;
  assert.equal(stats.sourceUrl.unknown,1);
  assert.equal(stats.sourceUrl.missing,0);
 }
});
test('a full deal supersedes the supplemental copy without shifting other flags',async()=>{
 const row={product_id:'322_1234567',url:null,name:'First product',price:80000};
 const other={...row,product_id:'322_1234568',name:'Second product'};
 const data=[row,other,{...other,url:sh},{...row,price_original:200000,url:sh}];
 const result=await scanDomain({domain:'shopee.vn',token:'local',pauseMs:0,toPage:1,fetchImpl:async()=>Response.json({data,total:data.length})});
 assert.deepEqual(result.identities,[[other.product_id,other.name]]);
 assert.equal(result.identityUrlCodesV1,'D');
 const stats=audit('shopee.vn-b1.json',result).Shopee;
 assert.equal(stats.validUrl,1);
 assert.equal(stats.unique,2);
 assert.equal(stats.sourceUrl.matchedItemId,1);
 assert.equal(stats.sourceUrl.idMismatch,1);
});
