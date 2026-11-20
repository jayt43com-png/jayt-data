import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planShards, estimateCoverage} from '../lib/shopee-feed-shard-plan.mjs';

const input = (changes = {}) => ({totalHint: 100, pageCap: 50, pageSize: 10,
 categories: ['Sách'], priceBands: [{min_price: 0, max_price: 99}], ...changes});

// Independent exact arithmetic verifies the estimate and every price boundary.
function verifyPlan(options, plan) {
 const bands = options.priceBands.filter(band => band.min_price <= band.max_price);
 const lowest = Math.min(...bands.map(band => band.min_price));
 const highest = Math.max(...bands.map(band => band.max_price));
 const width = BigInt(highest) - BigInt(lowest) + 1n;
 const divisor = BigInt(options.categories.length) * width * BigInt(options.pageSize);
 for (const category of options.categories) {
  const shards = plan.filter(shard => shard.category === category);
  assert.equal(shards[0].min_price, lowest);
  assert.equal(shards.at(-1).max_price, highest);
  let next = BigInt(lowest);
  for (const shard of shards) {
   assert.deepEqual(Object.keys(shard).sort(), ['category', 'max_pages', 'max_price', 'min_price']);
   assert.equal(BigInt(shard.min_price), next);
   assert.ok(shard.min_price <= shard.max_price);
   const numerator = BigInt(options.totalHint) * (BigInt(shard.max_price) - BigInt(shard.min_price) + 1n);
   const expectedPages = numerator / divisor + (numerator % divisor ? 1n : 0n);
   assert.equal(shard.max_pages, Number(expectedPages));
   assert.ok(shard.max_pages >= 1 && shard.max_pages <= (options.pageCap ?? 50));
   next = BigInt(shard.max_price) + 1n;
  }
 }
 assert.ok(plan.every(shard => options.categories.includes(shard.category)));
}

test('một danh mục: đủ dữ liệu -> đúng lát cắt và tổng trang', () => {
 const plan = planShards(input());
 assert.deepEqual(plan, [{category: 'Sách', min_price: 0, max_price: 99, max_pages: 10}]);
 assert.deepEqual(estimateCoverage(plan), {shardCount: 1, totalMaxPages: 10});
});

test('trường bắt buộc: thiếu từng trường -> chặn kế hoạch', () => {
 for (const field of ['totalHint', 'pageSize', 'categories', 'priceBands']) {
  const options = input(); delete options[field];
  assert.throws(() => planShards(options), /INVALID/);
 }
 assert.throws(() => planShards(), /TOTAL_HINT_INVALID/);
 for (const field of ['min_price', 'max_price']) {
  const options = input(); delete options.priceBands[0][field];
  assert.throws(() => planShards(options), /PRICE_INVALID/);
 }
});

test('khoảng chồng lấn: giao nhau, chung đầu mút, trùng hoặc lồng nhau -> chặn', () => {
 for (const band of [{min_price: 50, max_price: 150}, {min_price: 99, max_price: 150},
  {min_price: 0, max_price: 99}, {min_price: 10, max_price: 20}]) {
  assert.throws(() => planShards(input({priceBands: [...input().priceBands, band]})), /PRICE_BANDS_OVERLAP/);
 }
});

test('khoảng trống: không có khoảng hoặc mọi khoảng đảo -> không có lát cắt', () => {
 for (const priceBands of [[], [{min_price: 10, max_price: 9}],
  [{min_price: 10, max_price: 9}, {min_price: 5, max_price: 0}]]) {
  assert.deepEqual(planShards(input({priceBands})), []);
 }
 assert.deepEqual(planShards(input({totalHint: 0})), []);
});

test('danh mục rỗng: mảng rỗng -> không sinh truy vấn toàn sàn', () => {
 assert.deepEqual(planShards(input({categories: []})), []);
 for (const categories of [null, '', [''], [' '], [' Sách'], [0], [{}]]) {
  assert.throws(() => planShards(input({categories})), /CATEGOR/);
 }
});

test('danh mục trùng: tên hoặc mã số khác kiểu -> chặn truy vấn lặp', () => {
 for (const categories of [['Sách', 'Sách'], [123, '123'], [1, 1]]) {
  assert.throws(() => planShards(input({categories})), /CATEGORY_DUPLICATE/);
 }
 const options = input({categories: [123, 'Sách, truyện']});
 verifyPlan(options, planShards(options));
});

test('trần một trang: tổng vượt một trang -> chia giá, mọi lát đúng một trang', () => {
 const options = input({pageCap: 1, totalHint: 21});
 const plan = planShards(options);
 assert.deepEqual(plan.map(shard => [shard.min_price, shard.max_price, shard.max_pages]),
  [[0, 46, 1], [47, 93, 1], [94, 99, 1]]);
 verifyPlan(options, plan);
});

test('tổng lớn: vượt nhiều lần trần -> chia tiếp, phủ hết giá', () => {
 const options = input({totalHint: 100000, pageSize: 50,
  priceBands: [{min_price: 1, max_price: 100000}]});
 const plan = planShards(options);
 assert.ok(plan.length > options.categories.length * options.priceBands.length);
 assert.deepEqual(plan[0], {category: 'Sách', min_price: 1, max_price: 2500, max_pages: 50});
 assert.deepEqual(estimateCoverage(plan), {shardCount: plan.length, totalMaxPages: 2000});
 verifyPlan(options, plan);
});

test('biên trần: đúng sức chứa và hơn một món -> giữ hoặc chia đúng giá', () => {
 for (const totalHint of [499, 500, 501]) {
  const options = input({totalHint, priceBands: [{min_price: 0, max_price: 1000}]});
  const plan = planShards(options);
  assert.equal(plan.length > 1, totalHint > 500);
  verifyPlan(options, plan);
 }
});

test('nhiều khoảng liền kề: đầu vào đảo thứ tự -> phủ liên tục từng danh mục', () => {
 const options = input({categories: ['Sách', 'Gia dụng'], totalHint: 5000,
  priceBands: [{min_price: 50, max_price: 99}, {min_price: 0, max_price: 49}]});
 const plan = planShards(options);
 verifyPlan(options, plan);
 assert.deepEqual(plan, planShards({...options, priceBands: [...options.priceBands].reverse()}));
 assert.throws(() => planShards(input({priceBands: [{min_price: 0, max_price: 10},
  {min_price: 12, max_price: 20}]})), /PRICE_BANDS_GAP/);
});

test('giá đơn: giá 0 hoặc cực đại -> giữ giá; quá sức chứa -> báo không thể chia', () => {
 for (const price of [0, Number.MAX_SAFE_INTEGER]) {
  const options = input({totalHint: 500, priceBands: [{min_price: price, max_price: price}]});
  assert.deepEqual(planShards(options), [{category: 'Sách', min_price: price, max_price: price, max_pages: 50}]);
  assert.throws(() => planShards({...options, totalHint: 501}), /SHARD_PRICE_UNSPLITTABLE/);
 }
});

test('số không hợp lệ: âm, phân số, vô hạn, chuỗi hoặc vượt an toàn -> chặn', () => {
 for (const field of ['totalHint', 'pageCap', 'pageSize']) for (const value of [-1, 0.5, Infinity, NaN, '10', null, Number.MAX_SAFE_INTEGER + 1]) {
  assert.throws(() => planShards(input({[field]: value})), /INVALID/);
 }
 for (const field of ['pageCap', 'pageSize']) assert.throws(() => planShards(input({[field]: 0})), /INVALID/);
 assert.throws(() => planShards(input({pageCap: 51})), /PAGE_CAP_INVALID/);
 for (const field of ['min_price', 'max_price']) for (const value of [-1, 0.5, Infinity, '10', null]) {
  assert.throws(() => planShards(input({priceBands: [{min_price: 0, max_price: 99, [field]: value}]})), /PRICE_INVALID/);
 }
 for (const priceBands of [null, {}, [null]]) assert.throws(() => planShards(input({priceBands})), /INVALID/);
});

test('ổn định: gọi hai lần cùng đầu vào đóng băng -> đúng cùng kết quả, không sửa đầu vào', () => {
 const options = input({totalHint: 20000, categories: Object.freeze(['Công nghệ', 'Phụ kiện']),
  priceBands: Object.freeze([Object.freeze({min_price: 0, max_price: 99999})])});
 Object.freeze(options);
 const before = JSON.stringify(options), first = planShards(options), second = planShards(options);
 assert.deepEqual(first, second);
 assert.notStrictEqual(first[0], second[0]);
 assert.equal(JSON.stringify(options), before);
 verifyPlan(options, first);
});

test('tải lớn: tích số vượt số nguyên an toàn -> ước lượng chính xác bằng số nguyên', () => {
 const options = input({totalHint: Number.MAX_SAFE_INTEGER, pageSize: Number.MAX_SAFE_INTEGER,
  priceBands: [{min_price: 0, max_price: Number.MAX_SAFE_INTEGER}]});
 assert.deepEqual(planShards(options), [{category: 'Sách', min_price: 0, max_price: Number.MAX_SAFE_INTEGER, max_pages: 1}]);
 verifyPlan(options, planShards(options));
 assert.throws(() => planShards(input({totalHint: 100001, pageCap: 1, pageSize: 1,
  priceBands: [{min_price: 1, max_price: 100001}]})), /SHARD_PLAN_TOO_LARGE/);
});

test('tổng trang: rỗng, một và nhiều lát -> đếm và cộng đúng ngân sách', () => {
 assert.deepEqual(estimateCoverage([]), {shardCount: 0, totalMaxPages: 0});
 const options = input({totalHint: 1100});
 const plan = planShards(options);
 assert.deepEqual(estimateCoverage(plan), {shardCount: 3, totalMaxPages: 111});
 assert.deepEqual(estimateCoverage(planShards(input())), {shardCount: 1, totalMaxPages: 10});
 for (const plan of [null, {}, [null], [{}], [{max_pages: 0}], [{max_pages: 51}], [{max_pages: 1.5}], [{max_pages: '1'}]]) {
  assert.throws(() => estimateCoverage(plan), /INVALID/);
 }
});

test('đột biến: bỏ chặn khoảng chồng lấn -> bộ kiểm bắt được lỗi', async () => {
 const source = readFileSync(new URL('../lib/shopee-feed-shard-plan.mjs', import.meta.url), 'utf8');
 const broken = source.replace("throw new RangeError('PRICE_BANDS_OVERLAP')", '/* removed overlap guard */ void 0');
 assert.notEqual(broken, source);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(broken).toString('base64'));
 const overlapping = input({priceBands: [{min_price: 0, max_price: 99}, {min_price: 50, max_price: 99}]});
 assert.throws(() => planShards(overlapping), /PRICE_BANDS_OVERLAP/);
 assert.throws(() => assert.throws(() => mutant.planShards(overlapping), /PRICE_BANDS_OVERLAP/), assert.AssertionError);
});

test('kế hoạch mẫu: danh mục thật trong repo -> in kế hoạch và số lát cắt', () => {
 const source = readFileSync(new URL('../scripts/shopee-product-job.mjs', import.meta.url), 'utf8');
 const categoryList = source.match(/const FOCUS_CATEGORIES = \[([^\]]+)\]/)[1];
 const categories = [...categoryList.matchAll(/'([^']+)'/g)].map(match => match[1]);
 assert.ok(categories.includes('Sách') && categories.includes('Công nghệ'));
 const min = Number(source.match(/LISTING_MIN_VND = (\d+)/)[1]);
 const max = Number(source.match(/LISTING_MAX_VND = (\d+)/)[1]);
 // Query parameters for a simulation, not observed product prices or counts.
 const options = input({totalHint: 20000, pageSize: 100, categories,
  priceBands: [{min_price: min, max_price: 99999}, {min_price: 100000, max_price: 999999},
   {min_price: 1000000, max_price: max}]});
 const plan = planShards(options);
 verifyPlan(options, plan);
 console.log('Kế hoạch mẫu (totalHint mô phỏng; danh mục và biên giá từ scripts/shopee-product-job.mjs):',
  JSON.stringify({plan, ...estimateCoverage(plan)}));
});
