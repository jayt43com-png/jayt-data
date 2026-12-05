import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {parseGoldenGatePromoPage, fetchGoldenGatePromos, checkGoldenGatePromos} from '../lib/golden-gate-promos.mjs';
import {attachVenuePromosToDanang} from '../lib/venue-promos.mjs';
import {runVenuePromosJob, venuePromosExitCode} from '../scripts/venue-promos-job.mjs';

const now = Date.parse('2026-12-05T03:00:00Z');
const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-11687/pages.json', import.meta.url), 'utf8'));
const page = fixture.pages[0];
const parse = (patch = {}, time = now) => parseGoldenGatePromoPage({...page, ...patch}, {now: time});
const response = (html, status = 200) => ({ok: status === 200, status, text: async () => html});

test('nguồn Golden Gate: đủ nguồn, hạn, điều kiện -> hai ưu đãi có ngày kiểm', () => {
  const items = fixture.pages.flatMap(p => parseGoldenGatePromoPage(p, {now}));
  assert.equal(items.length, 2);
  assert.equal(items[0].discount_pct, 15);
  assert.equal(items[1].discount_pct, 10);
  assert.equal(items[0].observed_at, new Date(now).toISOString());
  assert.equal(items[0].expires_at, '2026-12-31');
  assert.match(items[0].conditions, /4 người.*đặt bàn trước/);
});
test('nguồn Golden Gate: thiếu hạn, điều kiện, nguồn hoặc phạm vi -> loại', () => {
  for (const [from, to] of [['31/12/2026', 'chưa công bố'], ['Áp dụng tại Đà Nẵng.', ''], ['Nhóm từ 4 người, đặt bàn trước; không cộng dồn ưu đãi.', '']]) {
    assert.deepEqual(parse({html: page.html.replace(from, to)}), []);
  }
  for (const url of ['https://evil.test/uu-dai/x', 'https://gogi.com.vn/', 'https://gogi.com.vn/search?q=uu-dai']) assert.deepEqual(parse({url}), []);
});
test('phạm vi Golden Gate: ngoài Đà Nẵng hoặc loại trừ Đà Nẵng -> loại', () => {
  for (const scope of ['Chỉ áp dụng tại Hà Nội.', 'Áp dụng toàn quốc, không áp dụng tại Đà Nẵng.', 'Áp dụng toàn quốc. Chỉ áp dụng tại Hà Nội.', 'Không áp dụng toàn quốc.']) {
    assert.deepEqual(parse({html: page.html.replace('Áp dụng tại Đà Nẵng.', scope)}), []);
  }
  assert.deepEqual(parse({html: page.html.replace('Áp dụng tại Đà Nẵng.', '') + '<footer>Đà Nẵng</footer>'}), []);
});
test('phủ định Golden Gate: chưa áp dụng -> loại và không gắn badge Đà Nẵng', () => {
  for (const scope of ['Chưa áp dụng tại Đà Nẵng.', 'Chưa áp dụng toàn quốc.', 'Áp dụng toàn quốc. Chưa áp dụng tại Đà Nẵng.']) {
    const items = parse({html: page.html.replace('Áp dụng tại Đà Nẵng.', scope)});
    assert.deepEqual(items, []);
    const snapshot = {shelves: [{id: 'danang-places', items: [{title: 'GoGi House Đà Nẵng'}]}]};
    attachVenuePromosToDanang(snapshot, {items}, {now});
    assert.equal(snapshot.shelves[0].items[0].deal_badge, undefined);
  }
});

test('hạn Golden Gate: ngày cuối còn hiệu lực, đúng nửa đêm Việt Nam -> loại', () => {
  assert.equal(parse({}, Date.parse('2026-12-31T16:59:59.999Z')).length, 1);
  assert.deepEqual(parse({}, Date.parse('2026-12-31T17:00:00Z')), []);
  assert.deepEqual(parse({}, Date.parse('2026-11-30T16:59:59Z')), []);
});
test('gắn chuỗi: đúng thương hiệu nhận badge, chuỗi khác và ưu đãi hết hạn -> không gắn', () => {
  const items = fixture.pages.flatMap(p => parseGoldenGatePromoPage(p, {now}));
  const snapshot = {shelves: [{id: 'danang-places', items: [{title: 'GoGi House Nguyễn Văn Linh'}, {title: 'Kichi Kichi Đà Nẵng'}, {title: 'Manwah Đà Nẵng'}]}]};
  attachVenuePromosToDanang(snapshot, {items}, {now});
  assert.equal(snapshot.shelves[0].items[0].deal_badge, 'Giảm 15% · hạn 31/12');
  assert.equal(snapshot.shelves[0].items[1].deal_badge, 'Giảm 10% · hạn 31/12');
  assert.equal(snapshot.shelves[0].items[2].deal_badge, undefined);
  const expired = {shelves: [{id: 'danang-places', items: [{title: 'GoGi House'}]}]};
  attachVenuePromosToDanang(expired, {items}, {now: Date.parse('2027-01-01T00:00:00Z')});
  assert.equal(expired.shelves[0].items[0].deal_badge, undefined);
});
test('bộ dò: trang chi tiết cùng host, trùng URL -> chỉ lấy một lần', async () => {
  const seen = [];
  const result = await fetchGoldenGatePromos({now, fetchImpl: async url => {
    seen.push(url);
    if (url === 'https://gogi.com.vn/') return response(`<a href="${page.url}">Ưu đãi</a><a href="${page.url}">Ưu đãi</a><a href="https://evil.test/uu-dai/x">Ưu đãi</a>`);
    return response(url === page.url ? page.html : '');
  }});
  assert.equal(result.rawItems[0].discount_pct, 15);
  assert.equal(seen.filter(u => u === page.url).length, 1);
  assert.equal(seen.some(u => u.includes('evil.test')), false);
});
test('bộ dò: hai ưu đãi khác nhau còn hạn -> đạt ngưỡng; trùng một ưu đãi -> giữ lỗi', async () => {
  for (const pages of [fixture.pages, [page, page]]) {
    const result = await fetchGoldenGatePromos({now, fetchImpl: async url => {
      const detail = pages.find(p => p.url === url);
      return response(detail ? detail.html : pages.filter(p => new URL(p.url).origin === new URL(url).origin).map(p => `<a href="${p.url}">Ưu đãi</a>`).join(''));
    }});
    assert.equal(result.failed, pages[1] === page);
    assert.equal(result.rawItems.length, pages[1] === page ? 1 : 2);
  }
});
test('chuỗi và điều kiện: Manwah, Sumo và điều kiện dài -> giữ thương hiệu cùng toàn bộ điều kiện', () => {
  for (const [host, name, id] of [['manwah.com.vn', 'Manwah', 'manwah'], ['sumobbq.com.vn', 'Sumo BBQ', 'sumo-bbq']]) {
    const tail = ' Không cộng dồn ưu đãi. '.repeat(15) + 'Không áp dụng thứ bảy.';
    const items = parse({url: `https://${host}/uu-dai/fixture`, html: page.html.replaceAll('GoGi', name).replace('</article>', `${tail}</article>`)});
    assert.equal(items[0].chain_id, id);
    assert.match(items[0].conditions, /Không áp dụng thứ bảy\.$/);
    const snapshot = {shelves: [{id: 'danang-places', items: [{title: `${name === 'Sumo BBQ' ? 'Sumo Yakiniku' : name} Đà Nẵng`}]}]};
    attachVenuePromosToDanang(snapshot, items, {now});
    assert.equal(snapshot.shelves[0].items[0].venue_promo.chain_id, id);
  }
});
test('bộ dò: 403, 0 dòng, mọi trang lỗi, quá giới hạn -> báo lỗi và chặn tải vô hạn', async () => {
  for (const status of [200, 403, 503]) {
    const result = await fetchGoldenGatePromos({now, fetchImpl: async () => response('', status)});
    assert.equal(result.rawItems.length, 0);
    assert.equal(result.failed, true);
    assert.equal(result.escalation, 'LEO_THANG');
  }
  let count = 0;
  const result = await fetchGoldenGatePromos({now, fetchImpl: async url => {
    count++;
    if (url === 'https://gogi.com.vn/') return response(Array.from({length: 50}, (_, i) => `<a href="/uu-dai/${i}">Ưu đãi</a>`).join(''));
    return response('', 503);
  }});
  assert.ok(count <= 4 + 12);
  assert.equal(result.failed, true);
});
test('job: nguồn Golden Gate 403 -> thoát lỗi, LEO_THANG, giữ bản cũ còn hạn', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gg-promos-'));
  try {
    const old = JSON.parse(await readFile('tests/fixtures/venue-promos-fixture.json', 'utf8'));
    await writeFile(join(root, 'promos.json'), JSON.stringify(old));
    const run = await runVenuePromosJob({root, outFile: 'promos.json', now, fetchImpl: async () => response('', 403)});
    assert.equal(run.failed, true);
    assert.equal(run.report.escalation, 'LEO_THANG');
    assert.equal(venuePromosExitCode(run), 1);
    assert.equal(run.report.retained_previous, true);
    assert.ok(run.report.items.length > 0);
    assert.equal(venuePromosExitCode({failed: false}), 0);
  } finally { await rm(root, {recursive: true, force: true}); }
});
test('lệnh job: nguồn 0 dòng hoặc 403 -> process exit 1 và stderr LEO_THANG', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gg-cli-'));
  try {
    const job = fileURLToPath(new URL('../scripts/venue-promos-job.mjs', import.meta.url));
    for (const status of [200, 403]) {
      const code = `globalThis.fetch = async () => ({ok: ${status === 200}, status: ${status}, text: async () => ''}); process.argv = ${JSON.stringify([process.execPath, job, '--out', join(root, `out-${status}.json`), '--now', new Date(now).toISOString()])}; await import(${JSON.stringify(new URL('../scripts/venue-promos-job.mjs', import.meta.url).href)});`;
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {encoding: 'utf8', timeout: 10000});
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /LEO_THANG/);
    }
    const ready = spawnSync(process.execPath, [job, '--fixture', '--out', join(root, 'ready.json')], {encoding: 'utf8', timeout: 10000});
    assert.equal(ready.status, 0, ready.stderr);
  } finally { await rm(root, {recursive: true, force: true}); }
});
test('bộ dò đầu ra: hai ưu đãi có nguồn và giờ kiểm mới -> đạt; thiếu, cũ, hết hạn, trùng -> lỗi', () => {
  const items = fixture.pages.flatMap(p => parseGoldenGatePromoPage(p, {now}));
  assert.deepEqual(checkGoldenGatePromos({items}, {now}), {active_count: 2, failed: false});
  for (const patch of [{observed_at: ''}, {observed_at: '2026-12-01T00:00:00Z'}, {expires_at: '2026-12-04'}, {source_url: 'https://evil.test/uu-dai/x'}, {da_nang_branches: []}]) {
    assert.equal(checkGoldenGatePromos({items: items.map(p => ({...p, ...patch}))}, {now}).failed, true);
  }
  assert.equal(checkGoldenGatePromos({items: [items[0], items[0]]}, {now}).failed, true);
  assert.equal(checkGoldenGatePromos({}, {now}).active_count, 0);
  assert.equal(checkGoldenGatePromos({items}, {now: now + 36 * 3600000}).failed, false);
  assert.equal(checkGoldenGatePromos({items}, {now: now + 36 * 3600000 + 1}).failed, true);
});
test('lệnh bộ dò: đọc offline, mã ra đúng và không thay tệp đầu vào', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gg-check-'));
  try {
    const file = join(root, 'promos.json');
    const items = fixture.pages.flatMap(p => parseGoldenGatePromoPage(p, {now}));
    const job = fileURLToPath(new URL('../scripts/venue-promos-job.mjs', import.meta.url));
    for (const rows of [items, [], [items[0], items[0]]]) {
      const input = JSON.stringify({items: rows});
      await writeFile(file, input);
      const result = spawnSync(process.execPath, [job, '--check-golden-gate', '--out', file, '--now', new Date(now).toISOString()], {encoding: 'utf8', timeout: 10000});
      assert.equal(result.status, rows === items ? 0 : 1, result.stderr);
      if (rows !== items) assert.match(result.stderr, /LEO_THANG/);
      assert.equal(await readFile(file, 'utf8'), input);
    }
  } finally { await rm(root, {recursive: true, force: true}); }
});
test('đăng ký và nối dây: chủ, bộ dò và kỳ tự động -> dùng đúng job', async () => {
  const registry = JSON.parse(await readFile('v2/phan-cong.json', 'utf8'));
  assert.equal(registry['fnb-promos-golden-gate'].owner, 'jayt-data');
  assert.equal(registry['fnb-promos-golden-gate'].detector, 'node scripts/venue-promos-job.mjs --check-golden-gate');
  assert.match(await readFile('feed-jobs.ps1', 'utf8'), /scripts\/venue-promos-job\.mjs/);
});
