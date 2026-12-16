import test from 'node:test';
import assert from 'node:assert/strict';
import {withCampaign, normalizeDealPayload, normalizeSnapshotBody} from '../lib/aff-campaign.mjs';
import {classifyLink, collectFromHtml, tally, clickFreshness} from '../scripts/affiliate-audit.mjs';

const P = 'https://go.isclix.com/deep_link/7056405346456083290';
const sh = encodeURIComponent('https://shopee.vn/product/43806869/24036048685');
test('M3-A: them dung chien dich theo san, giu nguyen dich', () => {
  assert.equal(withCampaign(`${P}?url=${sh}`), `${P}/4751584435713464237?url=${sh}`);
  const lz = 'https://www.lazada.vn/products/a-i1-s6065558828.html';
  assert.equal(new URL(withCampaign(`${P}?url=${encodeURIComponent(lz)}`)).searchParams.get('url'), lz);
  assert.match(withCampaign(`${P}?url=${encodeURIComponent('https://tiki.vn/p1.html?spid=2')}`), /\/4348614231480407268\?/);
  assert.match(withCampaign(`${P}?url=${encodeURIComponent('https://cellphones.com.vn/x.html')}`), /\/6259155740535091857\?/);
  for (const keep of [`${P}/4751584435713464237?url=${sh}`, `${P}?url=${encodeURIComponent('https://foody.vn/a')}`, 'https://shopee.vn/product/1/2', `${P}?url=${sh}&sub1=x`, null])
    assert.equal(withCampaign(keep), keep);
});
test('M3-A: chuan hoa payload deal song va than snapshot', () => {
  const p = {route: {aff_link: `${P}?url=${sh}`, destination_url: decodeURIComponent(sh)}, affiliateUrl: `${P}?url=${sh}`};
  assert.equal(normalizeDealPayload(p), 2);
  assert.equal(new URL(p.route.aff_link).searchParams.get('url'), p.route.destination_url);
  const body = {routes: [{aff_link: `${P}?url=${sh}`}, {aff_link: null}], resolver: {links: [{aff_link: `${P}?url=${sh}`}], catalog: [{affiliate_url: `${P}/4751584435713464237?url=${sh}`}]}, snapshot: {shelves: [{items: [{price_by_platform: [{affiliate_url: `${P}?url=${sh}`}]}]}]}};
  assert.equal(normalizeSnapshotBody(body), 3);
});
test('M3-A: phan loai link khach bam', () => {
  assert.equal(classifyLink(`${P}/4751584435713464237?url=${sh}`).kind, 'ok');
  assert.equal(classifyLink(`${P}?url=${sh}`).kind, 'thieu-campaign');
  assert.equal(classifyLink(`${P}/5087153089503673507?url=${sh}`).kind, 'sai-campaign');
  assert.equal(classifyLink(`https://go.isclix.com/deep_link/123/4751584435713464237?url=${sh}`).kind, 'sai-pub');
  assert.equal(classifyLink(`${P}/4751584435713464237?url=${sh}`, 'https://shopee.vn/product/1/9').kind, 'dich-lech');
  for (const raw of ['https://shopee.vn/product/1/2', 'https://s.shopee.vn/abc', 'https://vt.tiktok.com/x', 'https://tiki.vn/p1.html']) assert.equal(classifyLink(raw).kind, 'tho');
  const html = `<a href="https://shopee.vn/product/1/2">x</a><a href="/go/snapshot-ab">y</a><a href="https://www.facebook.com/jayt">z</a>`;
  const e = collectFromHtml('/', html);
  assert.deepEqual(e.map((x) => x.res.kind), ['tho']);
  const t = tally([{source: 'a', id: 1, link: 'l', res: {kind: 'ok', domain: 'shopee.vn'}}, {source: 'a', id: 2, link: 'l', res: {kind: 'tho', domain: 'shopee.vn'}}]);
  assert.equal(t.pct, 50);
});

test('dem-bam: bao chet khi click_daily khong co dong hom nay/hom qua (gio VN)', async () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const q = day => async () => ({results: [{day}]});
  assert.equal((await clickFreshness(q('2026-11-10'), now)).ok, false);
  assert.equal((await clickFreshness(q(null), now)).ok, false);
  assert.equal((await clickFreshness(q('2026-12-09'), now)).ok, true);
  assert.equal((await clickFreshness(q('2026-12-10'), now)).ok, true);
});
// 17/12 M3 (TĐH B2): lượt đủ mỗi 3 giờ UTC, lượt nhẹ chỉ deal 90 phút, không quét LIKE dòng cũ.
import {cheDoSoat, runAudit} from '../scripts/affiliate-audit.mjs';
test('B2 doc D1: che do soat theo gio UTC', () => {
  const du = cheDoSoat(new Date('2026-12-17T03:23:00Z'));
  assert.equal(du.du, true); assert.equal(du.since, '2026-12-16T03:23:00.000Z');
  const nhe = cheDoSoat(new Date('2026-12-17T04:23:00Z'));
  assert.equal(nhe.du, false); assert.equal(nhe.since, '2026-12-17T02:53:00.000Z'); assert.equal(nhe.cut24, '2026-12-16T04:23:00.000Z');
  assert.equal(cheDoSoat(new Date('2026-12-17T05:59:59Z')).du, false);
  assert.equal(cheDoSoat(new Date('2026-12-17T04:23:00Z'), true).du, true); // --full
});
const giaD1 = (sqls) => async (sql, params) => { sqls.push([sql, params]); return {results: []}; };
test('B2 doc D1: luot nhe khong quet LIKE dong cu, luot du co', async () => {
  const nhe = []; const r1 = await runAudit({query: giaD1(nhe), now: new Date('2026-12-17T04:23:00Z'), fix: true});
  assert.equal(r1.luotDu, false);
  assert.equal(nhe.filter(([s]) => s.includes('LIKE')).length, 0);
  assert.deepEqual(nhe.find(([s]) => s.includes('observed_at > ?'))[1], ['2026-12-17T02:53:00.000Z']);
  const du = []; const r2 = await runAudit({query: giaD1(du), now: new Date('2026-12-17T06:23:00Z'), fix: true});
  assert.equal(r2.luotDu, true);
  // khong sua gi thi khong doc lai dong cu lan hai
  assert.equal(du.filter(([s]) => s.includes('LIKE')).length, 1);
  assert.equal(du.find(([s]) => s.includes('LIKE'))[1][0], '2026-12-16T06:23:00.000Z');
});