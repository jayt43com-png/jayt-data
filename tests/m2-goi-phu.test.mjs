// 13/12 M2 (TĐH P0): phần chỉ vòng dữ liệu đọc tách sang khóa goi-phu:<giờ>; ghép lại phải y nguyên, thiếu tệp phụ thì không ghi gói.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {tachPhu, ghepPhu, docGoiDu, ghiPhu, donPhu} from '../lib/goi-phu.mjs';
import {publishSnapshotToD1} from '../scripts/publish-snapshot-d1.mjs';

const G = '2026-12-13T04:00:00.000Z', CU = '2026-12-13T02:00:00.000Z';
const goi = (luc = G) => ({snapshot: {generatedAt: luc, shelves: [{id: 'deals', items: [{id: 'a', platform: 'tiki'}]}]}, routes: [{goPath: '/go/snapshot-a'}], packed: 'br:x', resolver: {generatedAt: luc, coupons: [1], links: [{id: 1}], catalog: [{id: 2}]}});
const kho = (dong = null) => { const kv = new Map(), log = []; return {kv, log, q: async (sql, p = []) => {
 log.push(sql.slice(0, 40));
 if (sql.startsWith('INSERT INTO jayt_kv')) { kv.set(p[0], p[1]); return {meta: {changes: 1}}; }
 if (sql.startsWith('SELECT payload FROM jayt_kv')) return {results: kv.has(p[0]) ? [{payload: kv.get(p[0])}] : []};
 if (sql.startsWith('DELETE FROM jayt_kv')) { for (const k of [...kv.keys()]) if (k >= 'goi-phu:' && k < 'goi-phu;' && !p.includes(k)) kv.delete(k); return {meta: {changes: 1}}; }
 if (sql.startsWith('SELECT payload FROM site_snapshot_current')) return {results: dong ? [{payload: JSON.stringify(dong)}] : []};
 return {meta: {changes: 1}};
}}; };

test('tach roi ghep ra dung goi cu; Worker van thay resolver.generatedAt va routes', async () => {
 const g = goi(), phu = tachPhu(g), k = kho();
 assert.equal(g.phu, 'goi-phu:' + G); assert.deepEqual(g.resolver, {generatedAt: G, coupons: [1]}); assert.equal('packed' in g, false);
 assert.deepEqual(g.routes, goi().routes); assert.deepEqual(g.snapshot, goi().snapshot);
 await ghiPhu(k.q, phu);
 assert.deepEqual(await docGoiDu(k.q, g), goi());
 assert.equal(tachPhu(g), null);
});
test('goi kieu cu giu nguyen; thieu khoa hoac lech gio thi dung, tru khi goi con packed', async () => {
 const g = goi(), k = kho(); assert.equal(await docGoiDu(k.q, g), g); assert.equal(k.log.length, 0);
 const phu = tachPhu(g); await assert.rejects(docGoiDu(k.q, g), /GOI_PHU_THIEU/);
 k.kv.set(g.phu, JSON.stringify({...phu, generatedAt: CU})); await assert.rejects(docGoiDu(k.q, g), /GOI_PHU_LECH_GIO/);
 const con = {...g, packed: 'br:x'}; assert.equal(await docGoiDu(k.q, con), con);
 await assert.rejects(ghiPhu(async () => ({results: []}), phu), /GOI_PHU_DOC_LAI_LECH/);
 assert.equal(await docGoiDu(k.q, null), null);
 assert.equal(tachPhu({resolver: {links: []}}), null); assert.equal(tachPhu({snapshot: {generatedAt: G}}), null);
 assert.equal(ghepPhu(g, null), g);
});
test('don chi giu khoa cua goi moi va goi ngay truoc, khong dung khoa khac', async () => {
 const k = kho(); for (const x of ['goi-phu:1', 'goi-phu:2', 'goi-phu:3', 'ma:shopee']) k.kv.set(x, '{}');
 await donPhu(k.q, ['goi-phu:3', null, 'goi-phu:2']); assert.deepEqual([...k.kv.keys()], ['goi-phu:2', 'goi-phu:3', 'ma:shopee']);
});
test('publish: khoa phu ghi truoc dong goi; thieu tep phu thi khong ghi gi', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'phu-')), f = join(dir, 'p.json'), g = goi(), phu = tachPhu(g), cu = goi(CU); tachPhu(cu);
 await writeFile(f, JSON.stringify(g));
 const env = {CLOUDFLARE_API_TOKEN: 'x', CLOUDFLARE_ACCOUNT_ID: 'y', CLOUDFLARE_DATABASE_ID: 'z'}, chay = k => publishSnapshotToD1({snapshotFile: f, database: 'd', requireEnvelope: true, transport: 'd1-api', queryFn: k.q, env});
 const k1 = kho(cu); await assert.rejects(chay(k1), /GOI_PHU_THIEU_TEP/); assert.equal(k1.log.some(x => x.startsWith('INSERT')), false);
 await writeFile(f + '.phu', JSON.stringify(phu));
 const k2 = kho(cu); k2.kv.set(cu.phu, '{}'); k2.kv.set('goi-phu:cu-hon', '{}');
 assert.equal((await chay(k2)).ok, true);
 const ghi = k2.log.filter(x => x.startsWith('INSERT')); assert.match(ghi[0], /jayt_kv/); assert.match(ghi[1], /site_snapshot_current/);
 assert.deepEqual([...k2.kv.keys()], [cu.phu, g.phu]);
});
test('vong may: gan deal loi thi dung, khong con duong ghi goi chua gan', async () => {
 const y = await readFile(new URL('../.github/workflows/vong-du-lieu-cloud.yml', import.meta.url), 'utf8');
 assert.equal(y.includes('ghi goi chua gan"'), false); assert.match(y, /elif \[ \$c = 2 \]; then dung "gói quá cỡ/); assert.match(y, /dung\(\) \{.*KHÔNG GHI GÓI.*exit 1; \}/);
});