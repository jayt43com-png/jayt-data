import test from 'node:test';
import assert from 'node:assert/strict';
import {urlCode} from '../scripts/at-url-coverage.mjs';

test('Tiki matches seller spid, never the parent product',()=>{
 const base='https://tiki.vn/example-p3076657.html';
 const code=(q,id='62_19345210')=>urlCode('tiki.vn',id,base+q);
 assert.equal(code('?spid=19345210'),'I');
 assert.equal(code('?spid=19345210','62_3076657'),'D');
 assert.equal(code('','62_3076657'),'S');
 for (const q of ['?spid=19345210&spid=1','?spid=19345210#x','?spid=xyz','?spid=019345210','?SPID=19345210'])assert.equal(code(q),'S');
 assert.equal(code('?spid=19345210','476_19345210'),'S');
 assert.equal(urlCode('Tiki','62_19345210','https://tiki.vn.evil.test/a-p1.html?spid=19345210'),'X');
});
test('Lazada compares SKU -s as a string, never product -i or query substitutes',()=>{
 const base='https://www.lazada.vn/products/';
 const code=(tail,id='476_4392340044')=>urlCode('lazada.vn',id,base+tail);
 const path='ba-lo-i1193680234-s4392340044.html';
 assert.equal(code(path),'I');
 assert.equal(code(path,'476_1193680234'),'D');
 assert.equal(code(path,'62_4392340044'),'S');
 assert.equal(code('i4392340044.html'),'S');
 assert.equal(code(path+'?skuId=1'),'S');
 assert.equal(code('i123-s9007199254740993.html','476_9007199254740992'),'D');
 assert.equal(code('i123-s9007199254740993.html','476_9007199254740993'),'I');
 assert.equal(code('a/i123-s4392340044'),'X');
});
