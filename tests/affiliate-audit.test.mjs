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

test('dem-bam sau khi lọc robot: bấm thử jayt-qa quyết định sống hay chết; chưa có bản mới thì giữ luật cũ, không bấm thử', async () => {
  const now = new Date('2026-12-20T05:00:00Z');
  const chay = async ({day, coKhach = true, qaGhi = true, mua = 0}) => {
    let qa = 3, lan = 0;
    const q = async (sql, v) => {
      if (/MAX\(day\)/.test(sql)) return {results: [{day}]};
      if (/LIMIT 1/.test(sql)) return {results: coKhach ? [{key: 'khach:2026-12-14'}] : []};
      if (v[0] === 'click-qa:2026-12-20') return {results: [{payload: JSON.stringify({'jayt-qa': qa})}]};
      return {results: [{payload: JSON.stringify({mua})}]};
    };
    const r = await clickFreshness(q, now, async () => { lan++; if (qaGhi) qa++; });
    return [r.ok, lan];
  };
  assert.deepEqual(await chay({day: '2026-12-10'}), [true, 1], 'vắng khách, bộ đếm vẫn sống');
  assert.deepEqual(await chay({day: '2026-12-19', qaGhi: false}), [false, 1], 'bấm thử không ghi = chết');
  assert.deepEqual(await chay({day: '2026-12-10', mua: 2}), [false, 1], 'có máy bấm mua mà click_daily trống = chết');
  assert.deepEqual(await chay({day: '2026-12-10', coKhach: false}), [false, 0]);
  assert.deepEqual(await chay({day: '2026-12-19', coKhach: false}), [true, 0]);
});
