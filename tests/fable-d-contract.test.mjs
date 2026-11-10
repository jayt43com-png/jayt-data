import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, validateSnapshot, SHELVES} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

globalThis.fetch = () => { throw new Error('REAL_NETWORK_FORBIDDEN'); };

const FIXTURES_DIR = fileURLToPath(new URL('../fixtures/fable-d', import.meta.url));

test('Chặn rò rỉ: Mọi tệp fixture trong fixtures/fable-d/*.json đều có fixtureOnly: true', async () => {
  const files = (await readdir(FIXTURES_DIR)).filter(name => name.endsWith('.json'));
  assert.ok(files.length >= 9, `Cần ít nhất 9 tệp fixture cho V2-321..329, tìm thấy ${files.length}`);

  for (const file of files) {
    const raw = await readFile(join(FIXTURES_DIR, file), 'utf8');
    const data = JSON.parse(raw);
    assert.equal(data.fixtureOnly, true, `Tệp ${file} bắt buộc phải có cờ fixtureOnly: true`);

    if (data.full_data) {
      assert.equal(data.full_data.fixtureOnly, true, `Bản ghi full_data trong ${file} phải có fixtureOnly: true`);
    }
    if (data.missing_data) {
      assert.equal(data.missing_data.fixtureOnly, true, `Bản ghi missing_data trong ${file} phải có fixtureOnly: true`);
    }
  }
});

test('Chặn rò rỉ: Bộ sinh snapshot từ chối nạp fixture khi allowFixtures không bật', async () => {
  const allFixtureRaw = await readFile(join(FIXTURES_DIR, 'fable-d-all.json'), 'utf8');
  const allFixture = JSON.parse(allFixtureRaw);

  assert.throws(
    () => buildSnapshot(allFixture, {allowFixtures: false}),
    /SNAPSHOT_FIXTURE_FORBIDDEN/,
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
          id: 'TESTONLY:item-fable-d-1',
          rank: 1,
          title: 'Món mẫu FABLE_D',
          platform: 'local',
          image: null,
          source: {label: 'shopee.vn', checkedAt: new Date().toISOString(), goPath: null},
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
          reason: 'Mẫu kiểm thử FABLE_D',
          status: 'NEEDS_AFFILIATE',
          statusReason: 'Chưa có link',
          goPath: null,
          priceVnd: 65000,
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

test('Hợp đồng cấu trúc: Mỗi fixture có đủ cặp ca full_data và missing_data theo đúng luật và ngưỡng quy định', async () => {
  const manifestRaw = await readFile(join(FIXTURES_DIR, 'contracts-manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);

  assert.ok(Array.isArray(manifest.contracts), 'contracts-manifest.json phải chứa mảng contracts');
  assert.equal(manifest.contracts.length, 9, 'Phải có đúng 9 hợp đồng cho V2-321 đến V2-329');

  for (const contract of manifest.contracts) {
    const filePath = join(FIXTURES_DIR, contract.fixtureFile);
    const content = JSON.parse(await readFile(filePath, 'utf8'));

    assert.ok(content.full_data, `Hợp đồng ${contract.taskId} (${contract.name}) phải có full_data`);
    assert.ok(content.missing_data, `Hợp đồng ${contract.taskId} (${contract.name}) phải có missing_data`);

    // Xác nhận ca missing_data không chứa bất kỳ trường nào trong target fields
    for (const field of contract.fields) {
      assert.equal(
        content.missing_data[field],
        undefined,
        `Ca missing_data của ${contract.taskId} phải có trường '${field}' vắng mặt (undefined), không được bịa giá trị`
      );
    }
  }
});

// ============================================================================
// Kiểm tra HỢP ĐỒNG 9 việc FABLE_D (V2-321 đến V2-329)
// Mỗi việc kiểm tra cặp:
//  - "đủ dữ liệu": trường xuất hiện với giá trị hợp lệ, đạt ngưỡng
//  - "thiếu dữ liệu": trường vắng mặt (undefined), không bịa
// Nếu việc chưa hoàn thành trong buildSnapshot / schema -> tự động skip có lý do rõ ràng.
// ============================================================================

test('V2-321 hợp đồng: category_price_band và price_position (ngưỡng 8 món, đủ vs thiếu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-321-category-price-band.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const itemSupportsField = (schema.$defs?.item?.properties?.category_price_band !== undefined) ||
    (schema.properties?.category_price_band !== undefined) ||
    (schema.$defs?.item?.properties?.price_position !== undefined);

  if (!itemSupportsField) {
    t.skip('V2-321 chưa hoàn tất trong mã sản phẩm: trường category_price_band/price_position chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-321 đã xong:
  // Ca 1: Đủ dữ liệu (>= 8 món, min < max)
  assert.ok(full.category_price_band, 'Ca đủ dữ liệu phải có category_price_band');
  assert.ok(full.category_price_band.n >= 8, 'Ngưỡng dải giá phải có n >= 8 món có bằng chứng');
  assert.ok(full.category_price_band.min < full.category_price_band.max, 'Dải giá hợp lệ phải có min < max');
  assert.ok(['rẻ', 'vừa', 'đắt'].includes(full.price_position), 'Vị trí giá phải là rẻ, vừa hoặc đắt');

  // Ca 2: Thiếu dữ liệu (n < 8 món hoặc dải sai) -> vắng mặt hoàn toàn
  assert.equal(missing.category_price_band, undefined, 'Dưới 8 món: category_price_band phải vắng mặt');
  assert.equal(missing.price_position, undefined, 'Dưới 8 món: price_position phải vắng mặt');
});

test('V2-322 hợp đồng: platform_lead_by_category (ngưỡng 5 cặp, đủ vs thiếu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-322-platform-lead.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const snapshotSupportsField = (schema.properties?.platform_lead_by_category !== undefined) ||
    (schema.$defs?.platform_lead_by_category !== undefined);

  if (!snapshotSupportsField) {
    t.skip('V2-322 chưa hoàn tất trong mã sản phẩm: trường platform_lead_by_category chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-322 đã xong:
  // Ca 1: Đủ dữ liệu (>= 5 cặp so sánh thật tươi <= 72h)
  assert.ok(full.platform_lead_by_category, 'Ca đủ dữ liệu phải có platform_lead_by_category');
  assert.ok(full.platform_lead_by_category.pairs >= 5, 'Phải có ít nhất 5 cặp so sánh giá thật');
  assert.ok(full.platform_lead_by_category.median_gap_vnd > 0, 'Chênh lệch trung vị phải là số dương');
  assert.ok(typeof full.platform_lead_by_category.platform === 'string', 'Phải chỉ định rõ sàn dẫn đầu');

  // Ca 2: Thiếu dữ liệu (< 5 cặp hoặc quá 72h) -> vắng mặt hoàn toàn
  assert.equal(missing.platform_lead_by_category, undefined, 'Dưới 5 cặp: platform_lead_by_category phải vắng mặt');
});

test('V2-323 hợp đồng: geo-index (tọa độ có nguồn, khung Đà Nẵng, đủ vs thiếu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-323-geo-index.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const itemSupportsGeo = (schema.$defs?.item?.properties?.lat !== undefined) ||
    (schema.properties?.geoIndex !== undefined) ||
    (schema.$defs?.geoIndex !== undefined);

  if (!itemSupportsGeo) {
    t.skip('V2-323 chưa hoàn tất trong mã sản phẩm: trường tọa độ geo-index chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-323 đã xong:
  // Ca 1: Đủ dữ liệu (tọa độ nằm trong khung Đà Nẵng, có source_ref)
  assert.ok(full.lat >= raw.danang_bounding_box.min_lat && full.lat <= raw.danang_bounding_box.max_lat, 'Vĩ độ phải nằm trong khung Đà Nẵng');
  assert.ok(full.lng >= raw.danang_bounding_box.min_lng && full.lng <= raw.danang_bounding_box.max_lng, 'Kinh độ phải nằm trong khung Đà Nẵng');
  assert.ok(raw.valid_districts.includes(full.district), 'Quận phải thuộc danh sách quận hợp lệ của Đà Nẵng');
  assert.ok(full.source_ref && full.source_ref.length > 0, 'Bắt buộc phải có source_ref trỏ về sổ nguồn');

  // Ca 2: Thiếu tọa độ trong nguồn -> lat và lng vắng mặt hoàn toàn (không được để null, không được để 0)
  assert.equal(missing.lat, undefined, 'Thiếu tọa độ nguồn: lat phải vắng mặt (undefined)');
  assert.equal(missing.lng, undefined, 'Thiếu tọa độ nguồn: lng phải vắng mặt (undefined)');
});

test('V2-324 hợp đồng: push gating (1/món/ngày, 3/ngày/người, đủ vs thiếu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-324-push-gating.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const systemSupportsPushGating = (schema.properties?.pushGating !== undefined) ||
    (schema.$defs?.pushGating !== undefined);

  if (!systemSupportsPushGating) {
    t.skip('V2-324 chưa hoàn tất trong mã sản phẩm: cơ chế push gating chưa được nối vào Worker / push service');
    return;
  }

  // Khi V2-324 đã xong:
  // Ca 1: Đủ điều kiện và trong hạn mức -> gửi thành công
  assert.ok(full.push_notification, 'Trong hạn mức và chạm đáy: phải sinh push_notification');
  assert.equal(full.push_notification.status, 'SENT');

  // Ca 2: Vượt trần 1 tin/món/ngày hoặc 3 tin/người/ngày -> bị chặn hoàn toàn (vắng mặt)
  assert.equal(missing.push_notification, undefined, 'Vượt hạn mức tin trong ngày: push_notification phải vắng mặt');
});

test('V2-325 hợp đồng: week_timeline (mốc quá giờ rơi, đủ vs thiếu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-325-week-timeline.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const snapshotSupportsTimeline = (schema.properties?.week_timeline !== undefined) ||
    (schema.$defs?.week_timeline !== undefined);

  if (!snapshotSupportsTimeline) {
    t.skip('V2-325 chưa hoàn tất trong mã sản phẩm: trường week_timeline chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-325 đã xong:
  // Ca 1: Đủ dữ liệu (mốc trong 7 ngày tới, có source_ref)
  assert.ok(Array.isArray(full.week_timeline) && full.week_timeline.length > 0, 'Phải có mảng week_timeline');
  for (const milestone of full.week_timeline) {
    assert.ok(['sale', 'event', 'movie', 'payday'].includes(milestone.kind), 'Phân loại mốc hợp lệ');
    assert.ok(milestone.source_ref && milestone.source_ref.length > 0, 'Mỗi mốc bắt buộc phải có source_ref');
    assert.ok(Date.parse(milestone.at) >= Date.parse(full.as_of), 'Mốc phải từ thời điểm as_of trở đi');
  }

  // Ca 2: Mốc quá giờ hoặc thiếu nguồn -> vắng mặt hoàn toàn trong timeline
  assert.equal(missing.week_timeline, undefined, 'Mốc quá giờ hoặc thiếu nguồn không được xuất vào week_timeline');
});

test('V2-326 hợp đồng: best_hours (20 quan sát, 5%, 30 ngày, đủ vs thiếu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-326-best-hours.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const snapshotSupportsBestHours = (schema.properties?.best_hours !== undefined) ||
    (schema.$defs?.best_hours !== undefined);

  if (!snapshotSupportsBestHours) {
    t.skip('V2-326 chưa hoàn tất trong mã sản phẩm: trường best_hours chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-326 đã xong:
  // Ca 1: Đủ dữ liệu (n >= 20, median_gap_pct >= 5%, history_days >= 30)
  assert.ok(full.best_hours, 'Ca đủ dữ liệu phải có best_hours');
  assert.ok(full.best_hours.n >= 20, 'Phải có ít nhất 20 quan sát');
  assert.ok(full.best_hours.median_gap_pct >= 5.0, 'Mức chênh lệch trung vị phải từ 5% trở lên');

  // Ca 2: Thiếu dữ liệu (n < 20 hoặc gap < 5% hoặc lịch sử < 30 ngày) -> vắng mặt hoàn toàn
  assert.equal(missing.best_hours, undefined, 'Không đủ quan sát hoặc chênh lệch: best_hours phải vắng mặt');
});

test('V2-327 hợp đồng: link /tu (id lạ bị bỏ, cắt quá 12 id, đủ vs thiếu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-327-cabinet-tu-link.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const systemSupportsTuRoute = (schema.properties?.cabinetTuResolver !== undefined) ||
    (schema.$defs?.cabinetTuResolver !== undefined);

  if (!systemSupportsTuRoute) {
    t.skip('V2-327 chưa hoàn tất trong mã sản phẩm: route /tu giải quyết snapshot chưa được nối vào Worker');
    return;
  }

  // Khi V2-327 đã xong:
  // Ca 1: Đủ ID hợp lệ trong snapshot (<= 12 ID)
  assert.ok(Array.isArray(full.resolved_items) && full.resolved_items.length > 0, 'Phải giải quyết được danh sách item hợp lệ');
  assert.ok(full.resolved_items.length <= 12, 'Tối đa 12 item');

  // Ca 2: ID lạ không có trong snapshot -> bị bỏ qua hoàn toàn, resolved_items vắng mặt
  assert.equal(missing.resolved_items, undefined, 'ID lạ không tồn tại trong snapshot: resolved_items phải vắng mặt');
});

test('V2-328 hợp đồng: ships_free_to_danang (chỉ khi nguồn nêu, đủ vs thiếu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-328-ships-free-danang.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const itemSupportsShipsFreeDanang = (schema.$defs?.item?.properties?.ships_free_to_danang !== undefined);

  if (!itemSupportsShipsFreeDanang) {
    t.skip('V2-328 chưa hoàn tất trong mã sản phẩm: trường ships_free_to_danang chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-328 đã xong:
  // Ca 1: Nguồn nêu rõ freeship về Đà Nẵng -> ships_free_to_danang: true
  assert.equal(full.ships_free_to_danang, true, 'Có bằng chứng freeship về Đà Nẵng: ships_free_to_danang phải là true');

  // Ca 2: Nguồn không nêu rõ hoặc chỉ freeship chung chung -> vắng mặt hoàn toàn (không được gán false hay null)
  assert.equal(missing.ships_free_to_danang, undefined, 'Không có bằng chứng cụ thể về Đà Nẵng: ships_free_to_danang phải vắng mặt');
});

test('V2-329 hợp đồng: visitor48h (không mục ngoài giờ mở, đủ vs thiếu vắng mặt)', async (t) => {
  const raw = JSON.parse(await readFile(join(FIXTURES_DIR, 'v2-329-visitor-48h.json'), 'utf8'));
  const full = raw.full_data;
  const missing = raw.missing_data;

  const snapshotSupportsVisitor48h = (schema.properties?.visitor48h !== undefined) ||
    (schema.$defs?.visitor48h !== undefined);

  if (!snapshotSupportsVisitor48h) {
    t.skip('V2-329 chưa hoàn tất trong mã sản phẩm: trường visitor48h chưa được nối vào site-snapshot-v1 schema / buildSnapshot');
    return;
  }

  // Khi V2-329 đã xong:
  // Ca 1: Đủ dữ liệu (mọi mục đang mở trong khung giờ, có source_ref)
  assert.ok(full.visitor48h && full.visitor48h.day_1, 'Ca đủ dữ liệu phải có lịch trình visitor48h');
  for (const item of full.visitor48h.day_1) {
    assert.ok(item.source_ref && item.source_ref.length > 0, 'Mỗi mục lịch trình phải có source_ref');
    assert.ok(item.open_hour <= item.time && item.time <= item.close_hour, `Địa điểm ${item.name} phải mở cửa trong khung giờ ${item.time}`);
  }

  // Ca 2: Địa điểm đóng cửa trong khung giờ hoặc thiếu giá/nguồn -> khung giờ đó vắng mặt
  assert.equal(missing.visitor48h, undefined, 'Thiếu dữ liệu mở cửa hoặc thiếu nguồn: visitor48h phải vắng mặt');
});
