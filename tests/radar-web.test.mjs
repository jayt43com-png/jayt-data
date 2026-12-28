import test from 'node:test';
import assert from 'node:assert/strict';
import app,{visible,render} from '../src/radar-web.mjs';
import {pairs} from '../lib/radar-mau.mjs';
const at=Date.now()-3000,model=pairs[0].model,one={model,at,until:at+900000,c:90000,t:80000},data={items:[one]};
const env={JAYT_DATA_DB:{prepare:()=>({bind:()=>({first:()=>({details:JSON.stringify(data)})})})}};
const url='https://radar.jayt43.com/';
test('rank only current pairs, do not trust a URL from data',async()=>{
 const res=await app.fetch(new Request(url+'?go=malicious'),env);
 assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
 const text=await res.text();assert.match(text,/Tiki rẻ hơn 10.000đ/);assert.doesNotMatch(text,/malicious/);
 assert.equal(text.split('rel="sponsored noopener"').length,3);assert.match(text,/https:\/\/jayt43.com\/go\/snapshot-/);
 assert.ok(res.headers.get('content-security-policy').includes(text.match(/nonce="([^"]+)/)[1]));
});
test('HTML escape, tie and stock expiry',()=>{
 const html=render([{p:{...pairs[0],c:{...pairs[0].c,title:'<script>alert("x")'}},r:{...one,t:90000}}],'n',at);
 assert.ok(!html.includes('<script>alert'));assert.match(html,/Hai nơi bằng giá/);
 for(const row of [{model:'unknown'},{t:0},{c:true},{at:at+1},{until:at},{until:at+900001}])assert.deepEqual(visible({items:[{...one,...row}]},at),[]);
 assert.deepEqual(visible(data,at+900000),[]);
});
test('read-only, no unknown paths, no quotes during failure',async()=>{
 assert.equal((await app.fetch(new Request(url,{method:'HEAD'}),env)).body,null);
 assert.equal((await app.fetch(new Request(url,{method:'POST'}),env)).status,405);
 assert.equal((await app.fetch(new Request(url+'go'),env)).status,404);
 const res=await app.fetch(new Request(url),{});assert.equal(res.status,503);assert.doesNotMatch(await res.text(),/href="https:\/\/jayt43.com\/go/);
});
