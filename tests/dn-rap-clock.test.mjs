import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
test('cinema price proof retains original source and time across network failure',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rap-clock-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'rap.mjs'),url=pathToFileURL(file).href;
 writeFileSync(file,readFileSync(new URL('../dao-keo/rap.mjs',import.meta.url)));
 const web='https://metiz.vn/promotion/super-monday-thu-hai-sieu-hang-2.html';
 const stub=t.mock.method(globalThis,'fetch',async u=>new Response(u===web?'Ưu đãi 55.000 đồng/vé 2D':''));
 const start=Date.now(),[row]=(await import(url+'?fresh')).rap;
 assert.equal(row.nguon,web);assert.equal(row.gia,55);assert.ok(row.luc>=start&&row.luc<=Date.now());
 stub.mock.mockImplementation(async()=>{throw Error('offline')});
 const read=async (x,i)=>{
  writeFileSync(join(dir,'rap.json'),JSON.stringify({'metiz-t2':x}));
  return (await import(url+'?read='+i)).rap;
 };
 const older={...row,luc:start-48*36e5};
 assert.deepEqual(await read(older,1),[older]);
 assert.deepEqual(await read({...row,luc:start-72*36e5},2),[]);
 assert.deepEqual(await read({...row,nguon:'https://metiz.vn/'},3),[]);
 assert.deepEqual(await read({...row,luc:start+3600000},4),[]);
});
