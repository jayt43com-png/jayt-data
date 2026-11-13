'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {auditSnapshot, auditHtml} = require('../qa/img-audit.cjs');

const media = () => ({width: 480, height: 480, src: '/media/fixture.webp', placeholderColor: '#FFFFFF',
 fallback: {active: false, text: 'Đ'}, source: 'fixture', observed_at: '2026-11-11T00:00:00Z'});
const snapshot = () => ({schema: 'site-snapshot-v1', fixtureOnly: true, shelves: [{items: [{
 title: 'Đèn học', image: null, media: media(), source: 'fixture', observed_at: '2026-11-11T00:00:00Z'
}]}]});
const image = overrides => {
 const attrs = {src: '/media/fixture.webp', width: '480', height: '480', alt: 'Đèn học',
  onerror: "this.hidden=true;this.nextElementSibling.hidden=false", ...overrides};
 return '<img ' + Object.entries(attrs).filter(([, v]) => v !== undefined)
  .map(([k, v]) => `${k}="${v}"`).join(' ') + '><span hidden>Đ</span>';
};
const htmlCodes = html => auditHtml(html, {snapshot: snapshot()}).map(i => i.code);
const mediaCodes = change => {
 const s = snapshot(); change(s.shelves[0].items[0].media);
 return auditSnapshot(s).map(i => i.code);
};

test('cổng sạch: snapshot và HTML tiếng Việt đúng hợp đồng -> không lỗi', () => {
 assert.deepEqual(auditSnapshot(snapshot()), []);
 assert.deepEqual(htmlCodes(image()), []);
 assert.deepEqual(htmlCodes('<style>.x{box-shadow:none;backdrop-filter:none}</style>' + image()), []);
});

for (const key of ['width', 'height']) {
 const code = 'MEDIA_' + key.toUpperCase();
 test(`${key}: đủ số dương -> không lỗi`, () => assert.deepEqual(mediaCodes(m => {m[key] = 1;}), []));
 test(`${key}: thiếu trường -> lỗi riêng`, () => assert.deepEqual(mediaCodes(m => {delete m[key];}), [code]));
 test(`${key}: không, âm, chuỗi và số lẻ -> lỗi riêng`, () => {
  for (const v of [0, -1, '480', 0.5, null]) assert.deepEqual(mediaCodes(m => {m[key] = v;}), [code]);
 });
 test(`${key}: toàn bộ 1000 media lỗi -> không bỏ sót`, () => {
  const s = snapshot(), row = s.shelves[0].items[0]; row.media[key] = 0;
  s.shelves[0].items = Array.from({length: 1000}, () => structuredClone(row));
  assert.equal(auditSnapshot(s).filter(i => i.code === code).length, s.shelves[0].items.length);
 });
}

test('placeholder: hex hỗn hợp hoa thường -> không lỗi', () => assert.deepEqual(mediaCodes(m => {m.placeholderColor = '#aB12eF';}), []));
test('placeholder: thiếu màu -> lỗi riêng', () => assert.deepEqual(mediaCodes(m => {delete m.placeholderColor;}), ['MEDIA_PLACEHOLDER']));
test('placeholder: chuỗi rỗng, tên màu, hex ngắn, chèn CSS -> lỗi riêng', () => {
 for (const v of ['', 'white', '#fff', '#ffffff;background:red', null])
  assert.deepEqual(mediaCodes(m => {m.placeholderColor = v;}), ['MEDIA_PLACEHOLDER']);
});
test('placeholder: 1000 màu lỗi -> mỗi bản ghi bị bắt', () => {
 const s = snapshot(), row = s.shelves[0].items[0]; delete row.media.placeholderColor;
 s.shelves[0].items = Array.from({length: 1000}, () => structuredClone(row));
 assert.equal(auditSnapshot(s).length, s.shelves[0].items.length);
});

test('fallback: src null và fallback có chữ -> không lỗi', () => assert.deepEqual(mediaCodes(m => {m.src = null; m.fallback.active = true;}), []));
test('fallback: thiếu fallback -> lỗi riêng', () => assert.deepEqual(mediaCodes(m => {m.src = null; delete m.fallback;}), ['MEDIA_FALLBACK']));
test('fallback: tắt fallback hoặc chỉ khoảng trắng -> lỗi riêng', () => {
 for (const text of ['', '  ', '\n']) assert.deepEqual(mediaCodes(m => {m.src = null; m.fallback = {active: true, text};}), ['MEDIA_FALLBACK']);
 assert.deepEqual(mediaCodes(m => {m.src = null;}), ['MEDIA_FALLBACK']);
});
test('fallback: hàng rỗng và snapshot cũ không ảnh -> không tạo ảnh giả', () => {
 assert.deepEqual(auditSnapshot({shelves: []}), []);
 assert.deepEqual(auditSnapshot({shelves: [{items: [{image: null}]}]}), []);
});
test('media: không có đối tượng, src lỗi, ảnh không media -> chặn', () => {
 for (const value of [null, [], 'image']) {
  const s = snapshot(); s.shelves[0].items[0].media = value;
  assert.deepEqual(auditSnapshot(s).map(i => i.code), ['MEDIA_INVALID']);
 }
 for (const value of ['', undefined, 'data:image/png,broken', 'javascript:broken'])
  assert.deepEqual(mediaCodes(m => {m.src = value;}), ['MEDIA_SRC']);
 assert.deepEqual(auditSnapshot({shelves: [{items: [{image: '/one.webp'}]}]}).map(i => i.code), ['MEDIA_MISSING']);
 for (const s of [null, [], {}, {shelves: null}]) assert.deepEqual(auditSnapshot(s).map(i => i.code), ['SNAPSHOT_INVALID']);
});

for (const key of ['width', 'height']) {
 const code = 'HTML_' + key.toUpperCase();
 test(`HTML ${key}: một pixel -> không lỗi`, () => assert.deepEqual(htmlCodes(image({[key]: '1'})), []));
 test(`HTML ${key}: thiếu thuộc tính -> lỗi riêng`, () => assert.deepEqual(htmlCodes(image({[key]: undefined})), [code]));
 test(`HTML ${key}: không, âm, đơn vị CSS, số lẻ -> lỗi riêng`, () => {
  for (const value of ['0', '-1', '480px', '0.5', '']) assert.deepEqual(htmlCodes(image({[key]: value})), [code]);
 });
 test(`HTML ${key}: 500 ảnh lỗi -> không bỏ sót`, () => assert.equal(htmlCodes(image({[key]: '0'}).repeat(500)).length, 500));
}

test('alt: khớp tên món và Unicode tổ hợp -> không lỗi', () => {
 assert.deepEqual(htmlCodes(image({alt: 'Đèn học'})), []);
 assert.deepEqual(htmlCodes(image({src: '/decoration.webp', role: 'presentation', alt: ''})), []);
 assert.deepEqual(htmlCodes(image({alt: 'Đèn&#32;học'})), []);
});
test('alt: thiếu thuộc tính -> lỗi riêng', () => assert.deepEqual(htmlCodes(image({alt: undefined})), ['HTML_ALT']));
test('alt: trống, tên sai, tên chung hoặc trang trí có chữ -> lỗi riêng', () => {
 for (const alt of ['', ' ', 'Ảnh', 'Một món khác']) assert.deepEqual(htmlCodes(image({alt})), ['HTML_ALT']);
 assert.deepEqual(htmlCodes(image({role: 'presentation'})), ['HTML_ALT']);
});
test('alt: 500 ảnh sai tên -> mỗi ảnh bị bắt', () => assert.equal(htmlCodes(image({alt: 'Sai'}).repeat(500)).length, 500));

test('ảnh vỡ: src có giá trị và fallback -> không lỗi', () => assert.deepEqual(htmlCodes(image()), []));
test('ảnh vỡ: thiếu src -> lỗi riêng', () => assert.deepEqual(htmlCodes(image({src: undefined})), ['HTML_BROKEN_IMAGE']));
test('ảnh vỡ: src rỗng, data và javascript -> lỗi riêng', () => {
 for (const src of ['', ' ', 'data:image/png,broken', 'javascript:broken']) assert.deepEqual(htmlCodes(image({src})), ['HTML_BROKEN_IMAGE']);
});
test('ảnh vỡ: thiếu onerror, onerror trống -> lỗi fallback', () => {
 for (const onerror of [undefined, '', ' ']) assert.deepEqual(htmlCodes(image({onerror})), ['HTML_FALLBACK']);
});

test('logo: use trỏ sprite và symbol nội bộ -> không lỗi', () => {
 for (const href of ['/assets/platform-sprite.svg#shopee', '#shopee'])
  assert.deepEqual(htmlCodes(`<svg><symbol id="shopee"></symbol></svg><svg class="logo"><use href="${href}"></use></svg>`), []);
 assert.deepEqual(htmlCodes('<svg><use xlink:href="/assets/sprite.svg#tiki"></use></svg>'), []);
});
test('logo: ảnh logo ngoài sprite -> lỗi riêng', () => assert.deepEqual(htmlCodes(image({class: 'platform-logo'})), ['HTML_LOGO_SPRITE']));
test('logo: tên sàn không có class logo -> vẫn bắt ảnh ngoài sprite', () => {
 for (const alt of ['Shopee', 'TikTok Shop', 'Lazada', 'Tiki'])
  assert.deepEqual(htmlCodes(image({src: '/assets/platform.svg', alt})), ['HTML_LOGO_SPRITE']);
});
test('logo: thiếu symbol, tệp SVG riêng hoặc inline vẽ lại -> chặn', () => {
 for (const html of ['<svg><use href="#missing"></use></svg>', '<svg><use href="/logos/tiki.svg#logo"></use></svg>',
  '<svg><use></use></svg>', '<svg class="brand"><path d="M0 0"/></svg>']) assert.deepEqual(htmlCodes(html), ['HTML_LOGO_SPRITE']);
});
test('logo: 500 logo ngoài sprite -> không bỏ sót', () => assert.equal(htmlCodes(image({class: 'logo'}).repeat(500)).length, 500));

test('emoji: tiếng Việt, giá và số bình thường -> không lỗi', () => assert.deepEqual(htmlCodes('<p>Đáng tiền 100.000đ © 2026 JayT</p>'), []));
test('emoji: ký tự và thực thể số trong chữ/alt -> chặn', () => {
 for (const s of ['🔥', '&#x1f525;', '&#128293;', '1️⃣', '🇻🇳', '☀️']) assert.deepEqual(htmlCodes(`<p>${s}</p>`), ['HTML_EMOJI']);
 assert.ok(htmlCodes(image({alt: 'Đèn 🔥'})).includes('HTML_EMOJI'));
});
test('emoji: comment và mã script không hiển thị -> không lỗi', () => assert.deepEqual(htmlCodes('<!-- 🔥 --><script>const x="🔥"</script>'), []));
test('emoji: content CSS với ký tự hoặc escape -> chặn', () => {
 for (const content of ['🔥', '\\1f525 ']) assert.deepEqual(htmlCodes(`<style>.x:before{content:'${content}'}</style>`), ['HTML_EMOJI']);
});
test('emoji: 500 đoạn chữ lỗi -> không bỏ sót', () => assert.equal(htmlCodes('<p>🔥</p>'.repeat(500)).length, 500));

for (const [property, value, code] of [['box-shadow', '0 1px 4px #000', 'CSS_SHADOW'],
 ['backdrop-filter', 'blur(2px)', 'CSS_BACKDROP'], ['background', 'linear-gradient(red,blue)', 'CSS_GRADIENT']]) {
 test(`${property}: nền phẳng và none -> không lỗi`, () => assert.deepEqual(htmlCodes(`<i style="${property}:${property === 'background' ? '#FFFFFF' : 'none !important'}"></i>`), []));
 test(`${property}: khai báo bị cấm -> lỗi riêng`, () => assert.deepEqual(htmlCodes(`<i style="${property}:${value}"></i>`), [code]));
 test(`${property}: hoa thường, dòng mới, style và comment -> đúng phạm vi`, () => {
  assert.deepEqual(htmlCodes(`<style>.x{\n${property.toUpperCase()} : ${value}}</style>`), [code]);
  assert.deepEqual(htmlCodes(`<style>/* ${property}:${value} */ .x{color:red}</style>`), []);
 });
 test(`${property}: 500 khai báo lỗi -> không bỏ sót`, () => assert.equal(htmlCodes(`<i style="${property}:${value}"></i>`.repeat(500)).length, 500));
}
test('CSS: tiền tố WebKit, conic/radial/repeating và escape -> chặn', () => {
 assert.deepEqual(htmlCodes('<i style="-webkit-backdrop-filter:blur(1px)"></i>'), ['CSS_BACKDROP']);
 assert.deepEqual(htmlCodes('<i style="box-\\73 hadow:0 0 1px black"></i>'), ['CSS_SHADOW']);
 for (const kind of ['radial', 'conic', 'repeating-linear', 'repeating-radial'])
  assert.deepEqual(htmlCodes(`<i style="background:${kind}-gradient(red,blue)"></i>`), ['CSS_GRADIENT']);
});

function fixtures(fn) {
 const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jayt-img-audit-'));
 const dir = path.join(temp, 'tests', 'fixtures', 'V2-654');
 fs.mkdirSync(dir, {recursive: true});
 try { return fn(dir); }
 finally { fs.rmSync(temp, {recursive: true, force: true}); }
}
const cli = args => spawnSync(process.execPath, [path.resolve(__dirname, '../qa/img-audit.cjs'), ...args], {encoding: 'utf8', timeout: 20000});
test('CLI: fixture sạch -> PASS; phá từng điều kiện -> thoát 1 có vị trí', () => fixtures(dir => {
 const json = path.join(dir, 'snapshot.json');
 fs.writeFileSync(json, JSON.stringify(snapshot()));
 const before = fs.readFileSync(json);
 let result = cli([json]);
 assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /IMG_AUDIT PASS errors=0/);
 for (const [key, value, code] of [['width', 0, 'MEDIA_WIDTH'], ['height', null, 'MEDIA_HEIGHT'],
  ['placeholderColor', '', 'MEDIA_PLACEHOLDER']]) {
  const s = snapshot(); s.shelves[0].items[0].media[key] = value;
  fs.writeFileSync(json, JSON.stringify(s)); result = cli([json]);
  assert.equal(result.status, 1); assert.match(result.stderr, new RegExp(code + ' \\$\\.shelves'));
 }
 fs.writeFileSync(json, before); assert.deepEqual(fs.readFileSync(json), before);
}));
test('CLI: HTML lồng thư mục, asset local và CSS liên kết -> chỉ đọc và bắt lỗi', () => fixtures(dir => {
 const json = path.join(dir, 'snapshot.json'), root = path.join(dir, 'html'), nested = path.join(root, 'nested');
 fs.writeFileSync(json, JSON.stringify(snapshot())); fs.mkdirSync(nested, {recursive: true});
 fs.mkdirSync(path.join(root, 'media')); fs.writeFileSync(path.join(root, 'media/fixture.webp'), 'fixture');
 fs.writeFileSync(path.join(root, 'flat.css'), '.x{box-shadow:none}');
 const htmlFile = path.join(nested, 'index.html');
 const html = '<link rel="stylesheet" href="../flat.css?v=1">' + image(); fs.writeFileSync(htmlFile, html);
 let result = cli([json, root]); assert.equal(result.status, 0, result.stderr);
 assert.match(result.stdout, /html=1/); assert.equal(fs.readFileSync(htmlFile, 'utf8'), html);
 fs.writeFileSync(path.join(root, 'flat.css'), '.x{box-shadow:0 0 2px black}');
 result = cli([json, root]); assert.equal(result.status, 1); assert.match(result.stderr, /CSS_SHADOW/);
 fs.unlinkSync(path.join(root, 'media/fixture.webp'));
 result = cli([json, root]); assert.equal(result.status, 1); assert.match(result.stderr, /HTML_BROKEN_ASSET/);
}));
test('sprite local: symbol có thật, thiếu và mất tệp -> kết quả chính xác', () => fixtures(dir => {
 const json = path.join(dir, 'snapshot.json'), root = path.join(dir, 'html');
 fs.writeFileSync(json, JSON.stringify(snapshot())); fs.mkdirSync(root);
 const sprite = path.join(root, 'sprite.svg');
 fs.writeFileSync(sprite, '<svg><symbol id="shopee"></symbol></svg>');
 const file = path.join(root, 'index.html');
 fs.writeFileSync(file, '<svg class="logo"><use href="/sprite.svg#shopee"></use></svg>');
 assert.equal(cli([json, root]).status, 0);
 fs.writeFileSync(file, '<svg class="logo"><use href="/sprite.svg#missing"></use></svg>');
 let result = cli([json, root]); assert.equal(result.status, 1); assert.match(result.stderr, /HTML_LOGO_SPRITE/);
 fs.unlinkSync(sprite); result = cli([json, root]); assert.equal(result.status, 1); assert.match(result.stderr, /HTML_BROKEN_ASSET/);
}));
test('snapshot build thật: deriveMedia được nối -> đầu ra qua cổng ảnh offline', async () => {
 const {buildSnapshot} = await import('../scripts/build-snapshot.mjs');
 const {snapshotSample, now} = await import('../fixtures/site-snapshot.sample.mjs');
 const input = await snapshotSample();
 const built = buildSnapshot(input, {now, allowFixtures: true});
 assert.deepEqual(auditSnapshot(built), []);
 const item = built.shelves.flatMap(s => s.items)[0];
 assert.ok(item);
 delete item.media.width;
 assert.deepEqual(auditSnapshot(built).map(i => i.code), ['MEDIA_WIDTH']);
});
test('CLI: thiếu đầu vào, JSON hỏng, thư mục HTML rỗng -> thoát 1', () => fixtures(dir => {
 assert.equal(cli([]).status, 1);
 assert.equal(cli([path.join(dir, 'missing.json')]).status, 1);
 const json = path.join(dir, 'snapshot.json'); fs.writeFileSync(json, '{'); assert.equal(cli([json]).status, 1);
 fs.writeFileSync(json, JSON.stringify(snapshot()));
 const empty = path.join(dir, 'empty'); fs.mkdirSync(empty);
 const result = cli([json, empty]); assert.equal(result.status, 1); assert.match(result.stderr, /HTML_EMPTY/);
}));
test('tự động: lịch sáu giờ gọi testOffline quét bộ test -> CLI img-audit được gọi thật', () => {
 const read = p => fs.readFileSync(path.resolve(__dirname, '..', p), 'utf8');
 assert.match(read('.github/workflows/purchase-latency.yml'), /cron: '17 \*\/6 \* \* \*'/);
 assert.match(read('.github/workflows/purchase-latency.yml'), /await testOffline\(\)/);
 assert.match(read('scripts/test-offline.mjs'), /pattern = 'tests\/\*\*\/\*\.test\.\*'/);
 assert.match(read('scripts/test-offline.mjs'), /spawn\(process.execPath/);
});
