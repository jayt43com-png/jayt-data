import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {xetDong,ganGio,SQL_NOI_DUNG} from '../lib/ghi-it-dong.mjs';
const at='2027-01-02T04:12:13.000Z',later='2027-01-02T04:13:13.000Z';
const base={id:'test',priceVnd:50000,stock_read_at:at,stock_left:1,inStock:true,variant:'blue',gtin:'00012345678905'};
const row=(o,t)=>({id:'test',payload:JSON.stringify({...o,observedAt:t}),observed_at:t});
const db=new DatabaseSync(':memory:');
const sql=db.prepare('SELECT '+SQL_NOI_DUNG('r')+' AS v FROM (SELECT ? AS payload) r');
const prev=row(base,at);
for (const [k,v] of Object.entries({gtin:undefined,variant:'red',unit:'box',qty:2,condition:'used',currency:'USD',stock_read_at:later,stock_left:0,inStock:false,outOfStock:true,stock_source:'seller',status:'expired',hidden:true,expiresAt:later,route:{destination_url:'https://example.org/item'}})) {
 test('same price, new '+k+' must reach both writers',()=>{
  const next=row({...base,[k]:v},later);
  assert.deepEqual(xetDong(next,prev,Date.parse(later)),{ghi:next});
  assert.notEqual(sql.get(prev.payload).v,sql.get(next.payload).v);
 });
}
test('unchanged offer keeps write savings and cannot refresh stock on a price read',()=>{
 const next=row(base,later);
 assert.deepEqual(xetDong(next,prev,Date.parse(later)),{gio:later});
 const r={...prev};ganGio([r],new Map([['test',later]]),Date.parse(later));
 assert.equal(JSON.parse(r.payload).stock_read_at,at);
});
test.after(()=>db.close());
