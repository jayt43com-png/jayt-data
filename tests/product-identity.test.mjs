import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolveProductIdentity} from '../lib/product-identity.mjs';
const row = (id, extra = {}) => ({id, platform: id % 2 ? 'tiki' : 'shopee', brand: 'Anker', category: 'phone', name: 'Anker pin A123 128GB đen', model: 'A123', source: 'fixture', observed_at: '2026-01-01T00:00:00Z', ...extra});
const matched = (a,b) => resolveProductIdentity([a,b]).groups.some(g => g.items.length === 2);
test('nhận diện: 12 cặp cùng model hoặc GTIN -> ghép', () => {
 for (let i=0;i<12;i++) assert.equal(matched(row(1), row(2, {name: i % 2 ? 'ANKER pin A123 128 GB black' : 'Anker pin A123 128GB đen'})), true);
 assert.equal(matched(row(1,{gtin:'4006381333931',model:undefined}),row(2,{gtin:'4006381333931',model:undefined})),true);
});
test('nhận diện: 8 cặp sai và thiếu căn cứ -> loại có lý do', () => {
 const cases = [{brand:'khac'}, {category:'khac'}, {model:'B456'}, {name:'Anker pin A123 256GB đen'}, {name:'Anker pin A123 128GB trắng'}, {brand:''}, {category:''}, {model:undefined}];
 for (const change of cases) { const result = resolveProductIdentity([row(1),row(2,change)]); assert.equal(result.groups.length,2); assert.ok(result.rejected[0].reason); }
});
test('nhận diện: rỗng, ISBN và mã sai -> an toàn', () => {
 assert.deepEqual(resolveProductIdentity([]), {groups:[],rejected:[]});
 assert.equal(matched(row(1,{model:undefined,isbn:'9780306406157'}),row(2,{model:undefined,isbn:'9780306406157'})),true);
 assert.equal(matched(row(1,{model:undefined,gtin:'123'}),row(2,{model:undefined,gtin:'123'})),false);
});
test('nhận diện: phích cắm và công suất khác nhau bị loại', () => {
 for (const [a, b] of [[{name:'Anker A123 EU Plug'}, {name:'Anker A123 US Plug'}],
  [{name:'Anker A123 20W'}, {name:'Anker A123 30W'}], [{plug:'EU'}, {plug:'US'}], [{power:'20W'}, {power:'30W'}]]) {
  assert.equal(matched(row(1, a), row(2, b)), false);
 }
 assert.equal(matched(row(1, {name:'Anker A123 EU Plug 20W'}), row(2, {name:'Anker A123 EU Plug 20W'})), true);
});
test('nhận diện: 200 cặp fixture -> đúng và không ghép bắc cầu', () => {
 for(let i=0;i<200;i++) assert.equal(matched(row(2*i),row(2*i+1, i%2 ? {model:'other'} : {})),i%2===0);
 const groups = resolveProductIdentity([row(1),row(2),row(3,{model:'other'})]).groups;
 assert.deepEqual(groups.map(g=>g.items.length),[2,1]);
});
test('đột biến: bỏ kiểm biến thể -> test phát hiện', async () => {
 const source = await readFile(new URL('../lib/product-identity.mjs',import.meta.url),'utf8');
 const mutant = source.replace('if (JSON.stringify(va) !== JSON.stringify(vb))', 'if (false)')
  .replace("'./canonical-matcher.mjs'", JSON.stringify(new URL('../lib/canonical-matcher.mjs',import.meta.url).href));
 const mod = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 assert.equal(mod.resolveProductIdentity([row(1),row(2,{name:'Anker pin A123 256GB đen'})]).groups.length,1);
});
