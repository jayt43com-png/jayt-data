import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import { GHIM, ketLuan, locDong, moGoi } from '../scripts/dung-goi-web.mjs';
import { GOI, xetTuoi } from '../scripts/dung-goi-web-do.mjs';
const goi = (o) => { const chu = brotliCompressSync(Buffer.from(JSON.stringify(o))).toString('base64'); return [chu, { sha: 'x', sha256: createHash('sha256').update(chu).digest('hex') }]; };

test('chỉ mở bộ dựng khi sha256 đúng số ghim; đường dẫn thoát thư mục bị từ chối', () => {
  const [chu, g] = goi({ 'scripts/dung-goi.mjs': '1' }); assert.deepEqual(moGoi(chu, g), { 'scripts/dung-goi.mjs': '1' });
  assert.throws(() => moGoi(chu + 'A', g), /SAI_SHA256/); assert.throws(() => moGoi(chu), /SAI_SHA256/); assert.throws(() => moGoi(undefined, g), /SAI_SHA256/);
  for (const f of ['../a.js', '/etc/a', 'a/../../b', 'a\\b']) { const [c, h] = goi({ [f]: '1' }); assert.throws(() => moGoi(c, h), /DUONG_DAN/); }
  assert.match(GHIM.sha, /^[0-9a-f]{40}$/); assert.match(GHIM.sha256, /^[0-9a-f]{64}$/);
});

test('nhật ký công khai: chỉ dòng số đo đi qua, mã và vết lỗi bị giấu, chuỗi dài bị che', () => {
  assert.ok(locDong('GOI dung-san:lite:dl1 chu=10 da ghi')); assert.ok(locDong('D1 doc 34 dong, ghi 2 dong')); assert.ok(locDong('KIEM_CHEO dl1ck sitemap=40 muc-luc=1279 lech=0'));
  for (const d of ['const DS_KEY = "x";', '    at file:///tmp/a.js:1:2', 'Error: abc', '  GOI x']) assert.equal(locDong(d), null);
  assert.doesNotMatch(locDong('GO hong: ' + 'a'.repeat(40)), /a{32}/);
});

test('xanh mà không ghi gói nào là HỎNG', () => {
  assert.equal(ketLuan(0, ['GOI dung-san:a chu=1 da ghi ']).dat, true); assert.equal(ketLuan(0, []).dat, false); assert.equal(ketLuan(1, ['GOI dung-san:a chu=1 da ghi ']).dat, false);
  assert.deepEqual(ketLuan(0, ['GOI a chu=1 GIU BAN CU, rot x', 'GOI b chu=1 da ghi ']), { ghi: 1, giu: 1, dat: true });
});

test('bộ dò: thiếu hoặc quá 90 phút thì báo, đủ thì im', () => {
  const now = Date.now(), du = GOI.map((key) => ({ key, updated_at: new Date(now - 89 * 60000).toISOString() })); assert.equal(GOI.length, 52); assert.equal(new Set(GOI).size,52); assert.ok(GOI.every(k=>/:dl3(ck|k)?$/.test(k)));
  assert.deepEqual(xetTuoi(du, now), []); assert.equal(xetTuoi(du.slice(1), now).length, 1); assert.match(xetTuoi(du, now + 2 * 60000)[0], /cũ 91 phút/);
});

test('workflow: không pull_request, chỉ quyền đọc, không artifact hay cache, có concurrency', () => {
  const y = readFileSync(new URL('../.github/workflows/dung-goi-web.yml', import.meta.url), 'utf8').replace(/^\s*#.*$/gm, '');
  assert.doesNotMatch(y, /pull_request|upload-artifact|actions\/cache|write/); assert.match(y, /permissions:\s+contents: read/); assert.match(y, /concurrency:/); assert.match(y, /cron: '13,43 \* \* \* \*'/);
});

test('Dựng ngay sau khi ghi năm sàn, lịch dự phòng chỉ bỏ qua khi đủ gói hiện hành',async()=>{
 const {reuseScheduled}=await import('../scripts/dung-goi-web.mjs');
 const now=Date.now(),ready=GOI.map(key=>({key,updated_at:new Date(now-60000).toISOString()}));
 assert.equal(reuseScheduled('schedule',ready,now),true);
 for(const event of ['workflow_run','workflow_dispatch'])assert.equal(reuseScheduled(event,ready,now),false);
 for(const rows of [ready.slice(1),ready.map(r=>({...r,key:r.key.replace('dl3','dl2')})),[{...ready[0],updated_at:new Date(now+1).toISOString()},...ready.slice(1)]])assert.equal(reuseScheduled('schedule',rows,now),false);
 assert.equal(reuseScheduled('schedule',ready,now+25*60000),false);
 const wf=readFileSync(new URL('../.github/workflows/dung-goi-web.yml',import.meta.url),'utf8');
 assert.ok(wf.includes('M1 Ghi deals:<san> moi 30 phut (jayt_kv)'));
 assert.ok(wf.includes('workflow_run.head_repository.full_name == github.repository'));
 assert.ok(wf.includes("workflow_run.conclusion == 'success'"));
});
