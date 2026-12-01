import test from 'node:test';
import assert from 'node:assert/strict';

const isBook = it => {
 if (it?.isbn) return true;
 const raw = String(it?.category ?? it?.cat ?? '').normalize('NFC').toLowerCase();
 if (!raw) return false;
 if (/(?:^|[^\p{L}\p{N}])(sách|truyện|books?|ebooks?)(?:$|[^\p{L}\p{N}])/u.test(raw)) return true;
 const ascii = raw.replace(/s[ạàảã]ch/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
 return /(?:^|[^a-z0-9])(sach|truyen)(?:$|[^a-z0-9])/.test(ascii);
};

const parseOcr = (text, pathToFile) => {
 const ocrWords = new Map();
 for (const line of String(text || '').split(/\r?\n/)) {
  const [p, n] = line.split('\t');
  const key = pathToFile.get(p);
  if (key && /^\d+$/.test((n ?? '').trim())) ocrWords.set(key, Number(n));
 }
 return ocrWords;
};

const selectOcrBannerIndices = (items, { getPlatform, getWords, isBookFn = isBook, isRasterBanner = () => false, minWords = 12, maxOcrRatio = 0.35, minCleanPerPlatform = 5 }) => {
 const byPlatform = new Map();
 (Array.isArray(items) ? items : []).forEach((it, idx) => {
  const plat = String(getPlatform(it) ?? 'khac');
  if (!byPlatform.has(plat)) byPlatform.set(plat, { total: 0, raster: 0, candidates: [] });
  const bucket = byPlatform.get(plat);
  bucket.total++;
  if (isRasterBanner(it)) { bucket.raster++; return; }
  const w = Number(getWords(it) ?? 0);
  if (w >= minWords && !isBookFn(it)) bucket.candidates.push({ idx, w });
 });
 const flagged = new Set();
 for (const bucket of byPlatform.values()) {
  const maxByRatio = Math.floor(bucket.total * maxOcrRatio);
  const maxKeepClean = Math.max(0, bucket.total - bucket.raster - Math.min(minCleanPerPlatform, bucket.total));
  const limit = Math.min(maxByRatio, maxKeepClean);
  bucket.candidates.sort((a, b) => b.w - a.w || a.idx - b.idx);
  for (const c of bucket.candidates.slice(0, limit)) flagged.add(c.idx);
 }
 return flagged;
};

test('isBook phân biệt sách và sạch, không khớp nhầm sachet/booking', () => {
 assert.equal(isBook({ category: 'Sách văn học' }), true);
 assert.equal(isBook({ category: 'Nhà sách' }), true);
 assert.equal(isBook({ cat: 'nha_sach' }), true);
 assert.equal(isBook({ cat: 'nha-sach' }), true);
 assert.equal(isBook({ category: 'Sa\u0301ch thiếu nhi' }), true);
 assert.equal(isBook({ category: 'Books & Ebooks' }), true);
 assert.equal(isBook({ isbn: '9786041234567' }), true);

 assert.equal(isBook({ category: 'Làm sạch da' }), false);
 assert.equal(isBook({ category: 'Thực phẩm sạch Đà Nẵng' }), false);
 assert.equal(isBook({ category: 'La\u0300m sa\u0323ch nhà cửa' }), false);
 assert.equal(isBook({ category: 'Sachet dầu gội' }), false);
 assert.equal(isBook({ category: 'Booking khách sạn' }), false);
 assert.equal(isBook(null), false);
 assert.equal(isBook({}), false);
});

test('parseOcr khớp đường dẫn có dấu tiếng Việt, thư mục con và bỏ qua dòng lỗi', () => {
 const pathToFile = new Map([
  ['C:\\Dự án\\assets\\deals\\áo-khoác-đà-nẵng.jpg', 'áo-khoác-đà-nẵng.jpg'],
  ['C:\\Dự án\\assets\\deals\\lazada\\1.jpg', 'lazada/1.jpg'],
  ['C:\\Dự án\\assets\\deals\\shopee\\1.jpg', 'shopee/1.jpg'],
 ]);
 const stdout = [
  'C:\\Dự án\\assets\\deals\\áo-khoác-đà-nẵng.jpg\t18\tGiảm giá 50%',
  'C:\\Dự án\\assets\\deals\\lazada\\1.jpg\t22\tLazMall Freeship',
  'C:\\Dự án\\assets\\deals\\shopee\\1.jpg\t3\tÁo thun',
  'C:\\Dự án\\assets\\deals\\shopee\\1.jpg\t',
  'C:\\Dự án\\assets\\deals\\shopee\\1.jpg\tNaN',
  'dòng cảnh báo không hợp lệ',
 ].join('\r\n');
 const map = parseOcr(stdout, pathToFile);
 assert.equal(map.get('áo-khoác-đà-nẵng.jpg'), 18);
 assert.equal(map.get('lazada/1.jpg'), 22);
 assert.equal(map.get('shopee/1.jpg'), 3);
 assert.equal(map.size, 3);
});

test('giới hạn gắn cờ OCR theo sàn ngăn 70% Lazada bị đẩy xuống cuối', () => {
 const items = [];
 for (let i = 0; i < 100; i++) {
  items.push({ plat: 'lazada', words: i < 70 ? 12 + (i % 25) : 4 });
 }
 for (let i = 0; i < 100; i++) {
  items.push({ plat: 'shopee', words: i < 20 ? 15 : 3 });
 }
 for (let i = 0; i < 4; i++) {
  items.push({ plat: 'tiki', words: 16 });
 }
 const flagged = selectOcrBannerIndices(items, {
  getPlatform: it => it.plat,
  getWords: it => it.words,
 });
 const lazFlagged = items.filter((it, idx) => it.plat === 'lazada' && flagged.has(idx));
 const lazClean = items.filter((it, idx) => it.plat === 'lazada' && !flagged.has(idx));
 const shpFlagged = items.filter((it, idx) => it.plat === 'shopee' && flagged.has(idx));
 const tikiFlagged = items.filter((it, idx) => it.plat === 'tiki' && flagged.has(idx));

 assert.equal(lazFlagged.length, 35);
 assert.equal(lazClean.length, 65);
 const minFlaggedWords = Math.min(...lazFlagged.map(x => x.words));
 const maxUnflaggedCandidateWords = Math.max(...lazClean.filter(x => x.words >= 12).map(x => x.words));
 assert.ok(minFlaggedWords >= maxUnflaggedCandidateWords);
 assert.equal(shpFlagged.length, 20);
 assert.equal(tikiFlagged.length, 0);
});
