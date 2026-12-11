// 11/12 M2 (TĐH, báo cáo sáng M3): checkedAt của mã = giờ đọc nguồn thật, không phải giờ export / giờ làm mới.
// Ca âm: mã nguồn cũ 10 giờ phải vẫn hiện 10 giờ sau export và sau khi ghi ma:<sàn>.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LAZADA_OFFERS_SCHEMA} from '../scripts/lazada-offers-job.mjs';
import {exportStudioBundle} from '../scripts/export-studio-bundle.mjs';
import {publishMaKv} from '../scripts/publish-ma-kv.mjs';

const NOW = Date.parse('2026-12-02T14:00:00.000Z');
const OLD = new Date(NOW - 10 * 3600e3).toISOString();

test('ca âm: mã Lazada/CellphoneS đọc nguồn cách 10 giờ vẫn mang checkedAt 10 giờ (không bị ghi thành giờ export)', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-m2-ck-'));
 const exp = '2026-12-31T16:59:59.000Z';
 const png = Buffer.alloc(1500, 0x42);
 Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(png, 0);
 const mkAff = (plat, url) => `https://go.isclix.com/deep_link/7056405346456083290/${plat === 'tiki' ? '4348614231480407268' : plat === 'lazada' ? '5087153089503673507' : '6259155740535091857'}?url=${encodeURIComponent(url)}`;
 const aff = mkAff('tiki', 'https://tiki.vn/sp-p1.html');
 const baseRoute = {goPath: `/go/snapshot-${createHash('sha256').update(aff).digest('hex').slice(0, 24)}`, status: 'verified', fixtureOnly: false, aff_link: aff, destination_url: 'https://tiki.vn/sp-p1.html', platform: 'tiki'};
 const fresh = new Date(NOW - 30 * 60000).toISOString();
 try {
  for (const d of ['src', 'state/inbox/lazada', 'state/inbox/cellphones']) await mkdir(join(root, d), {recursive: true});
  await writeFile(join(root, 'src/site-snapshot.json'), JSON.stringify({schema: 'site-snapshot-v1', generatedAt: fresh, fixtureOnly: false, shelves: [{id: 'deals', title: 'Deal', status: 'READY', emptyReason: null, items: [{
   id: 'tiki:tiki.vn:1', rank: 1, title: 'Đèn bàn học LED chống cận', platform: 'tiki', image: 'https://salt.tikicdn.com/ts/product/1.jpg',
   source: {label: 'tiki.vn', checkedAt: fresh, goPath: baseRoute.goPath}, expiresAt: exp, refresh_by: exp, reason: 'Giảm 20%', status: 'AVAILABLE',
   statusReason: 'AFFILIATE_CAPTURE_VERIFIED', goPath: baseRoute.goPath, priceVnd: 150000, terms: null, code: null}]}]}));
  await writeFile(join(root, 'src/snapshot-routes.json'), JSON.stringify([baseRoute]));
  await writeFile(join(root, 'state/inbox/lazada/offers-2026-12-02.json'), JSON.stringify({schema: LAZADA_OFFERS_SCHEMA, observed_at: OLD, fixtureOnly: false, offers: [
   {slug: 'dorabot-vpbank-80k', title: 'VPBank hằng ngày: giảm 80.000đ đơn từ 800.000đ tại Lazada', discount_vnd: 80000, min_spend_vnd: 800000, expires_at: exp, source: 'vpbank.com.vn', source_url: 'https://dorabot.io/ma-giam-gia/lazada/', destination_url: 'https://www.lazada.vn/voucher/', affiliate_url: mkAff('lazada', 'https://www.lazada.vn/voucher/')}]}));
  await writeFile(join(root, 'state/inbox/cellphones/partner-offers-2026-12-02.json'), JSON.stringify({schema: 'cellphones-partner-offers-v1', observed_at: OLD, fixtureOnly: false, offers: [
   {slug: 'iprice-nam-a-bank', title: '[Nam Á Bank] Voucher CellphoneS giảm 5% tối đa 1 Triệu cho đơn hàng từ 10 Triệu', partner: 'Nam Á Bank', how: 'thanh toán', discount_pct: 5, max_discount_vnd: 1000000, min_spend_vnd: 10000000, expires_at: exp, url: 'https://cellphones.com.vn/danh-sach-khuyen-mai', source: 'iprice.vn', source_url: 'https://iprice.vn/nam-a-bank/'}]}));
  const summary = await exportStudioBundle({sourceRoot: root, outDir: join(root, 'out'), now: NOW, fetchImpl: async () => new Response(png, {status: 200, headers: {'content-type': 'image/png'}})});
  const bundle = JSON.parse(await readFile(summary.bundlePath, 'utf8'));
  const shelf = id => (bundle.snapshot?.shelves || bundle.shelves || []).find(s => s.id === id);
  for (const id of ['vouchers-lazada', 'vouchers-cellphones']) {
   const items = shelf(id)?.items || [];
   assert.ok(items.length >= 1, id + ' có mã');
   for (const it of items) assert.equal(it.source?.checkedAt, OLD, `${id} ${it.id}: checkedAt phải là giờ nguồn 10 giờ trước`);
  }
  // Sau khi ghi ma:<sàn>: checkedAt từng mã giữ nguyên; giờ làm mới khóa nằm ở refreshedAt riêng.
  const calls = [];
  await publishMaKv(bundle, {query: async (sql, params) => { calls.push({sql, params}); return {results: []}; }, now: NOW + 5 * 60000, sources: {lazada: {ok: true, at: OLD}}});
  const up = calls.find(c => /INSERT/.test(c.sql) && c.params[0] === 'ma:lazada');
  const p = JSON.parse(up.params[1]);
  assert.equal(p.items[0].source.checkedAt, OLD);
  assert.equal(p.refreshedAt, new Date(NOW + 5 * 60000).toISOString());
  assert.equal(up.params[2], OLD, 'cột generated_at = giờ nguồn');
 } finally {
  await rm(root, {recursive: true, force: true});
 }
});
