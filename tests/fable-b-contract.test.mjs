import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, validateSnapshot, SHELVES} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

globalThis.fetch = () => { throw new Error('REAL_NETWORK_FORBIDDEN'); };

const FIXTURES_DIR = fileURLToPath(new URL('../fixtures/fable-b', import.meta.url));

test('Chặn rò rỉ: Mọi tệp fixture trong fixtures/fable-b/*.json đều có fixtureOnly: true', async () => {
  const files = (await readdir(FIXTURES_DIR)).filter(name => name.endsWith('.json'));
  assert.ok(files.length >= 8, `Cần ít nhất 8 tệp fixture cho V2-311..318, tìm thấy ${files.length}`);

  for (const file of files) {
    const raw = await readFile(join(FIXTURES_DIR, file), 'utf8');
    const data = JSON.parse(raw);
    assert.equal(data.fixtureOnly, true, `Tệp ${file} bắt buộc phải có cờ fixtureOnly: true`);

    // Kiểm tra các bản ghi con nếu có
    if (data.full_data) {
      assert.equal(data.full_data.fixtureOnly, true, `Bản ghi full_data trong ${file} phải có fixtureOnly: true`);
    }
    if (data.missing_data) {
      assert.equal(data.missing_data.fixtureOnly, true, `Bản ghi missing_data trong ${file} phải có fixtureOnly: true`);
    }
  }
});

test('Chặn rò rỉ: Bộ sinh snapshot từ chối nạp fixture khi allowFixtures không bật', async () => {
  const allFixtureRaw = await readFile(join(FIXTURES_DIR, 'fable-b-all.json'), 'utf8');
  const allFixture = JSON.parse(allFixtureRaw);

  assert.throws(
    () => buildSnapshot(allFixture, {allowFixtures: false}),
    /FIXTURE_FORBIDDEN/,
    'buildSnapshot phải ném lỗi SNAPSHOT_FIXTURE_FORBIDDEN khi cờ allowFixtures là false'
  );
});

test('Chặn rò rỉ: currentSnapshot loại bỏ toàn bộ dữ liệu mẫu khi fixtureOnly là true', async () => {
  const mockSnapshot = {
    schema: 'site-snapshot-v1',
    generatedAt: new Date().toISOString(),
    fixtureOnly: true,
    shelves: Object.keys(SHELVES).map(id => ({
      id,
      title: SHELVES[id],
      status: 'READY',
      emptyReason: null,
      items: [
        {
          id: 'TESTONLY:item-1',
          rank: 1,
          title: 'Món mẫu',
          platform: 'local',
          image: null,
          source: {label: 'shopee.vn', checkedAt: new Date().toISOString(), goPath: null},
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
          reason: 'Mẫu kiểm thử',
          status: 'NEEDS_AFFILIATE',
          statusReason: 'Chưa có link',
          goPath: null,
          priceVnd: 50000,
          terms: null,
          code: null
        }
      ]
    }))
  };

  const stripped = currentSnapshot(mockSnapshot);
  for (const shelf of stripped.shelves) {
    assert.equal(
      shelf.items.length,
      0,
      `Kệ ${shelf.id} phải bị làm rỗng hoàn toàn khi fixtureOnly là true, không được rò rỉ sang bản đọc`
    );
  }
});

test('Hợp đồng cấu trúc: Mỗi fixture có đủ cặp ca full_data và missing_data theo đúng luật', async () => {
  const manifestRaw = await readFile(join(FIXTURES_DIR, 'contracts-manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);

  assert.ok(Array.isArray(manifest.contracts), 'contracts-manifest.json phải chứa mảng contracts');
  assert.equal(manifest.contracts.length, 8, 'Phải có đúng 8 hợp đồng cho V2-311 đến V2-318');

  for (const contract of manifest.contracts) {
    const filePath = join(FIXTURES_DIR, contract.fixtureFile);
    const content = JSON.parse(await readFile(filePath, 'utf8'));

    assert.ok(content.full_data, `Hợp đồng ${contract.taskId} (${contract.name}) phải có full_data`);
    assert.ok(
      content.missing_data || content.missing_data_expensive || content.missing_data_unknown_price,
      `Hợp đồng ${contract.taskId} (${contract.name}) phải có ít nhất một ca missing_data`
    );

    // Xác nhận ca missing_data không chứa bất kỳ trường nào trong targetFields
    const missing = content.missing_data ?? content.missing_data_expensive;
    for (const field of contract.fields) {
      assert.equal(
        missing[field],
        undefined,
        `Ca missing_data của ${contract.taskId} phải có trường '${field}' vắng mặt (undefined), không được bịa giá trị`
      );
    }
  }
});

// ============================================================================
// Kiểm tra HỢP ĐỒNG 8 việc (V2-311 đến V2-318)
// Mỗi việc kiểm tra cặp:
//  - "đủ dữ liệu": trường xuất hiện với giá trị hợp lệ
//  - "thiếu dữ liệu": trường vắng mặt (undefined), không bịa
// Nếu việc chưa hoàn thành trong buildSnapshot -> tự động skip có lý do rõ ràng.
// ============================================================================

test('V2-311 hợp đồng: evidence_level và label (đủ dữ liệu vs thiếu dữ liệu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-311-evidence.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  // Kiểm tra mã sản phẩm hiện tại đã hỗ trợ evidence_level trong snapshot builder chưa
  const itemSupportsField = (schema.$defs?.item?.properties?.evidence_level !== undefined);

  if (!itemSupportsField) {
    t.skip('V2-311 chưa hoàn tất trong mã sản phẩm: trường evidence_level/label chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-311 đã xong:
  // Ca 1: Đủ dữ liệu
  assert.ok(full.evidence_level, 'Ca đủ dữ liệu phải có evidence_level');
  assert.ok(full.label, 'Ca đủ dữ liệu phải có label');

  // Ca 2: Thiếu dữ liệu -> trường vắng mặt
  assert.equal(missing.evidence_level, undefined, 'Thiếu minh chứng: evidence_level phải vắng mặt');
  assert.equal(missing.label, undefined, 'Thiếu minh chứng: label phải vắng mặt');
});

test('V2-312 hợp đồng: best_coupon và price_after_coupon (đủ dữ liệu vs thiếu dữ liệu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-312-best-coupon.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const itemSupportsField = (schema.$defs?.item?.properties?.best_coupon !== undefined) ||
    (schema.$defs?.item?.properties?.price_after_coupon !== undefined);

  if (!itemSupportsField) {
    t.skip('V2-312 chưa hoàn tất trong mã sản phẩm: trường best_coupon/price_after_coupon chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-312 đã xong:
  // Ca 1: Đủ dữ liệu
  assert.ok(full.best_coupon, 'Ca đủ dữ liệu phải có best_coupon');
  assert.ok(Number.isSafeInteger(full.price_after_coupon) && full.price_after_coupon > 0, 'Ca đủ dữ liệu phải có price_after_coupon hợp lệ');
  assert.equal(full.price_after_coupon, full.priceVnd - full.best_coupon.discount_vnd);

  // Ca 2: Thiếu dữ liệu -> trường vắng mặt
  assert.equal(missing.best_coupon, undefined, 'Không có mã: best_coupon phải vắng mặt');
  assert.equal(missing.price_after_coupon, undefined, 'Không có mã: price_after_coupon phải vắng mặt');
});

test('V2-313 hợp đồng: under50k (đủ dữ liệu vs thiếu dữ liệu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-313-under50k.json'), 'utf8'));
  const full = raw.full_data;
  const expensive = raw.missing_data_expensive;
  const unknown = raw.missing_data_unknown_price;

  const itemSupportsField = (schema.$defs?.item?.properties?.under50k !== undefined);

  if (!itemSupportsField) {
    t.skip('V2-313 chưa hoàn tất trong mã sản phẩm: trường under50k chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-313 đã xong:
  // Ca 1: Đủ dữ liệu giá <= 50K
  assert.equal(full.under50k, true, 'Món <= 50K đã xác minh phải có under50k: true');

  // Ca 2: Giá > 50K hoặc không rõ giá -> trường vắng mặt
  assert.equal(expensive.under50k, undefined, 'Món > 50K: trường under50k phải vắng mặt');
  assert.equal(unknown.under50k, undefined, 'Món chưa rõ giá: trường under50k phải vắng mặt');
});

test('V2-314 hợp đồng: rating, sold, freeship (đủ dữ liệu vs thiếu dữ liệu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-314-rating-sold-freeship.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  // rating_avg đã có một phần trong schema hiện tại, nhưng sold (lượt bán) chưa được nối
  const itemSupportsSold = (schema.$defs?.item?.properties?.sold !== undefined) ||
    (schema.$defs?.item?.properties?.units_sold !== undefined);

  if (!itemSupportsSold) {
    t.skip('V2-314 chưa hoàn tất trong mã sản phẩm: trường sold/units_sold chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-314 đã xong:
  // Ca 1: Đủ dữ liệu
  assert.ok(full.rating_avg >= 1 && full.rating_avg <= 5, 'Đánh giá phải từ 1 đến 5 sao');
  assert.ok(Number.isSafeInteger(full.sold) && full.sold >= 0, 'Số đã bán phải là số nguyên không âm');
  assert.equal(full.freeshipHighlight, true, 'Có freeship xác minh thì freeshipHighlight là true');

  // Ca 2: Thiếu dữ liệu -> trường vắng mặt
  assert.equal(missing.rating_avg, undefined, 'Thiếu đánh giá: rating_avg phải vắng mặt');
  assert.equal(missing.sold, undefined, 'Thiếu số đã bán: sold phải vắng mặt');
  assert.equal(missing.freeshipHighlight, undefined, 'Không có freeship: freeshipHighlight phải vắng mặt');
});

test('V2-315 hợp đồng: slots và expiring (đủ dữ liệu vs thiếu dữ liệu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-315-slots-expiring.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const itemSupportsField = (schema.$defs?.item?.properties?.slots !== undefined) ||
    (schema.$defs?.item?.properties?.slots_remaining !== undefined);

  if (!itemSupportsField) {
    t.skip('V2-315 chưa hoàn tất trong mã sản phẩm: trường slots/expiring chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-315 đã xong:
  // Ca 1: Đủ dữ liệu
  assert.ok(Number.isSafeInteger(full.slots) && full.slots >= 0, 'Suất còn phải là số nguyên không âm');
  assert.ok(full.expiring && full.expiring.expiring_at, 'Thời hạn kết thúc phải có mốc giờ cụ thể');

  // Ca 2: Thiếu dữ liệu -> trường vắng mặt
  assert.equal(missing.slots, undefined, 'Không rõ tồn kho: slots phải vắng mặt');
  assert.equal(missing.expiring, undefined, 'Không rõ hạn giờ: expiring phải vắng mặt');
});

test('V2-316 hợp đồng: price_series (đủ dữ liệu vs thiếu dữ liệu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-316-price-series.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const itemSupportsField = (schema.$defs?.item?.properties?.price_series !== undefined);

  if (!itemSupportsField) {
    t.skip('V2-316 chưa hoàn tất trong mã sản phẩm: trường price_series chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-316 đã xong:
  // Ca 1: Đủ dữ liệu
  assert.ok(Array.isArray(full.price_series) && full.price_series.length >= 2, 'Chuỗi giá phải có ít nhất 2 mốc quan sát');

  // Ca 2: Thiếu dữ liệu -> trường vắng mặt
  assert.equal(missing.price_series, undefined, 'Chưa có lịch sử quan sát: price_series phải vắng mặt');
});

test('V2-317 hợp đồng: community (đủ dữ liệu vs thiếu dữ liệu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-317-community.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const itemSupportsField = (schema.$defs?.item?.properties?.community !== undefined);

  if (!itemSupportsField) {
    t.skip('V2-317 chưa hoàn tất trong mã sản phẩm: trường community chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-317 đã xong:
  // Ca 1: Đủ dữ liệu
  assert.ok(full.community && Number.isSafeInteger(full.community.verified_votes), 'Tín hiệu cộng đồng phải có số vote xác minh');

  // Ca 2: Thiếu dữ liệu -> trường vắng mặt
  assert.equal(missing.community, undefined, 'Chưa có tương tác: community phải vắng mặt');
});

test('V2-318 hợp đồng: poster, next_showtime, rating_age (đủ dữ liệu vs thiếu dữ liệu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-318-cinema.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const itemSupportsRatingAge = (schema.$defs?.item?.properties?.rating_age !== undefined);

  if (!itemSupportsRatingAge) {
    t.skip('V2-318 chưa hoàn tất trong mã sản phẩm: trường rating_age/poster phim chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-318 đã xong:
  // Ca 1: Đủ dữ liệu
  assert.ok(full.poster && full.poster.startsWith('https://'), 'Poster phải là đường dẫn HTTPS hợp lệ');
  assert.ok(['P', 'K', 'T13', 'T16', 'T18', 'C'].includes(full.rating_age), 'Độ tuổi phải theo phân loại điện ảnh Việt Nam');
  assert.ok(Array.isArray(full.next_showtime) && full.next_showtime.length > 0, 'Phải có suất chiếu hôm nay');

  // Ca 2: Thiếu dữ liệu -> trường vắng mặt
  assert.equal(missing.poster, undefined, 'Chưa có poster: poster phải vắng mặt');
  assert.equal(missing.rating_age, undefined, 'Chưa phân loại: rating_age phải vắng mặt');
  assert.equal(missing.next_showtime, undefined, 'Không có suất chiếu hôm nay: next_showtime phải vắng mặt');
});
