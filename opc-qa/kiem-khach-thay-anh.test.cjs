#!/usr/bin/env node
'use strict';
// Test of the per-block photo ratio logic of kiem-khach-thay.cjs in a real Chromium on a synthetic page (a frame counts only with a decoded <img>, >=40px, not svg/icon; <100% needs a ledger reason).
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, 'kiem-khach-thay.cjs'), 'utf8');
const a = src.indexOf("const BLOCKS = ["), b = src.indexOf("let photoLedger"); assert.ok(a > 0 && b > a, 'helper block found');
const lib = new Function('return (function(){' + src.slice(a, b) + '; return {BLOCKS, blockOf, framesInPage, sachImgs, collectFramesFn: null, photoByBlock};})()')();
let pw; for (const c of [process.env.PLAYWRIGHT_DIR, 'playwright', 'D:\\Công Việc MMO\\OPC JayT\\JayT-Dự Án Giá Trị Cộng Đồng\\node_modules\\playwright'].filter(Boolean)) { try { pw = require(c); break; } catch { /* next */ } }
// 1x1 PNG scaled by width/height attributes (a REAL decoded raster; the logic needs naturalWidth>0 AND rendered >= 40px)
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const frame = (kind, img) => `<figure class="jt-frame jt-frame--${kind}"><div class="jt-frame__box"><svg class="jt-frame__icon" width="32" height="32"></svg>${img || ''}</div></figure>`;
let n = 0; const good = k => { n++; return frame(k, `<img class="jt-frame__img" src="${PNG}#${n}" width="120" height="80" alt="anh ${k} ${n}">`); };
const broken = k => frame(k, `<img class="jt-frame__img" src="https://127.0.0.1:1/x.jpg" width="120" height="80" alt="hong ${k}">`);
const html = `<body>
<section><h2>Tối nay ăn gì?</h2>${good('food')}${good('cafe')}${frame('food')}${broken('food')}</section>
<section><h2>1 phim, 3 rạp</h2>${good('film')}${good('film')}</section>
<section><h2>Tuần này ở Đà Nẵng</h2>${good('event')}</section>
<section><h2>Sự kiện</h2>${good('event')}${frame('event')}</section>
<section><h2>Góc sách</h2>${frame('film')}</section>
<section><h2>Cáp sạc</h2><div style="display:none">${broken('food')}</div><figure class="jt-frame" style="width:0;height:0;overflow:hidden;padding:0;margin:0;border:0"></figure></section>
<section><h2>Deal hôm nay</h2><figure class="jt-frame"><img src="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='80' height='80'/>" width="80" height="80"></figure></section></body>`;
(async () => {
  const browser = await pw.chromium.launch({headless: true}), page = await browser.newPage();
  try {
    await page.setContent(html); await page.waitForTimeout(800);
    const frames = await page.evaluate(lib.framesInPage), r = lib.photoByBlock(frames, null);
    assert.deepEqual([r.quan.real, r.quan.frames], [2, 4], 'quan: 2 real of 4 (empty frame + broken image do not count)');
    assert.deepEqual([r.rap.real, r.rap.frames], [2, 2]); assert.equal(r.rap.ok, true, 'rap 100% ok');
    assert.deepEqual([r['dia-danh'].real, r['dia-danh'].frames], [1, 1]);
    assert.deepEqual([r['su-kien'].real, r['su-kien'].frames], [1, 2]); assert.equal(r['su-kien'].ok, false, 'su-kien 50% no reason => not ok');
    assert.deepEqual([r.sach.real, r.sach.frames], [0, 1]); assert.equal(r.sach.ok, false);
    assert.deepEqual([r.deal.real, r.deal.frames], [0, 1], 'svg/data icon is not a photo'); assert.equal(r.deal.ok, false);
    const withWhy = lib.photoByBlock(frames, {blocks: {quan: {reason: 'quan chua co anh, dang xin phep'}, 'su-kien': {reason: ''}}});
    assert.equal(withWhy.quan.ok, true, 'ledger reason excuses a block below 100%'); assert.equal(withWhy['su-kien'].ok, false, 'empty reason does not excuse');
    assert.equal(lib.blockOf('Quán cà phê làm việc'), 'quan'); assert.equal(lib.blockOf('Đang diễn ra · Sự kiện'), 'su-kien'); assert.equal(lib.blockOf('Tủ của tôi'), 'tu');
    assert.equal(r.khac, undefined, '13/12: khung an (display:none, 0x0) khach khong thay thi khong dem');
    await page.setContent('<div id="jt-view-sach"><img src="'+PNG+'#s1" width="90" height="120" alt="sach 1"><img src="https://127.0.0.1:1/b.jpg" width="90" height="120" alt="sach hong" style="display:none"><img src="'+PNG+'#s2" width="20" height="20"><details><summary>Them</summary><img src="https://127.0.0.1:1/c.jpg" width="52" height="52" loading="lazy"></details><div hidden><img src="https://127.0.0.1:1/d.jpg" width="52" height="52"></div></div>'); await page.waitForTimeout(800);
    let s = lib.photoByBlock(await page.evaluate(lib.sachImgs), null); assert.deepEqual([s.sach.real, s.sach.frames, s.sach.ok], [1, 1, true], '13/12: /sach dem anh dang hien >=40px trong #jt-view-sach; trong details dong / [hidden] khong dem');
    await page.setContent('<div id="jt-view-sach"><img src="https://127.0.0.1:1/b.jpg" width="90" height="120" alt="sach hong"></div>'); await page.waitForTimeout(800);
    s = lib.photoByBlock(await page.evaluate(lib.sachImgs), null); assert.equal(s.sach.ok, false, 'anh sach hong => truot');
    await page.setContent('<main></main>'); s = lib.photoByBlock(await page.evaluate(lib.sachImgs), null); assert.equal(s.sach.ok, false, 'khong thay #jt-view-sach => truot');
    const fk = [{heading: 'Su kien Da Nang', real: false, label: 'x'}], so = until => lib.photoByBlock(fk, {blocks: {'su-kien': {reason: 'ly do that', until}}})['su-kien'].ok;
    assert.deepEqual([so('2999-01-01'), so('2020-01-01'), so(undefined)], [true, false, true], '13/12: ly do qua han until => truot');
    const soThat = require('path').join(__dirname, '..', 'config', 'anh-ly-do.json'); assert.ok(JSON.parse(require('fs').readFileSync(soThat, 'utf8')).blocks, '13/12: so ly do phai doc duoc (truoc day hong cu phap \\k nen moi ly do bi bo qua)');
    console.log('kiem-khach-thay-anh PASS: empty/broken/svg frames not counted, <100% needs a ledger reason');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
