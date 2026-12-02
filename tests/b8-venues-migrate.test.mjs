// tests/b8-venues-migrate.test.mjs
// Chay bang: node --test tests/b8-venues-migrate.test.mjs
// Khong mang, khong goi npm ngoai, tuong thich Node.js >= 20.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  migrateLegacyVenues,
  recomputeDuChuan,
  validatePeriods,
  generateInsertSql,
  formatPhotoQueueMarkdown,
  runCli,
} from '../scripts/migrate-venues-76.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL_PATH = path.resolve(__dirname, '../migrations/0001_b8_venues.sql');
const FIXED_NOW = new Date('2026-12-02T03:00:00Z');

function makeValidVenue(index, overrides = {}) {
  const num = String(index).padStart(2, '0');
  return {
    id: `dn-${num}`,
    place_id: `ChIJ_DN_${num}`,
    ten: `Quán Mì Quảng Số ${num}`,
    ten_cu: null,
    quan: 'Hải Châu',
    dia_chi: `${index} Bạch Đằng, Hải Châu, Đà Nẵng`,
    lat: 16.0678,
    lng: 108.2208,
    periods: [{ open: { day: 3, time: '0700' }, close: { day: 3, time: '2100' } }],
    loai: 'an_uong',
    muc_gia: 'binh_dan',
    doi_tac: 0,
    lan_kiem: '2026-11-20',
    dishes: [
      { ten_mon: 'Mì Quảng gà', gia_vnd: 35000, ngay_thay: '2026-11-20', nguon: 'thuc_don_chup' },
      { ten_mon: 'Mì Quảng tôm thịt', gia_vnd: 40000, ngay_thay: '2026-11-20', nguon: 'thuc_don_chup' },
      { ten_mon: 'Trà đá', gia_vnd: 5000, ngay_thay: '2026-11-20', nguon: 'quan_gui' },
    ],
    ...overrides,
  };
}

function makeSourcedPhoto(venueId, suffix = '1', overrides = {}) {
  return {
    id: `${venueId}_photo_${suffix}`,
    path_r2: `venues/${venueId}/main-${suffix}.webp`,
    nguon: 'tu_chup',
    tac_gia: 'CTV Đà Nẵng',
    giay_phep: 'JayT-Internal',
    bang_chung_path: `B8/bang-chung/${venueId}-${suffix}.jpg`,
    ngay_chup: '2026-11-20',
    phash: `a1b2c3d4e5f6${venueId.replace(/[^a-z0-9]/gi, '')}${suffix}`,
    ...overrides,
  };
}

test('01. Chuyen doi du truong quan hop le va tinh du_chuan = 1 khi dat du 6 dieu kien', () => {
  const venue = makeValidVenue(1, {
    ten_cu: 'Mì Quảng Bà Bảy cũ',
    doi_tac: 1,
    uu_dai_rieng: 'Giảm 15.000đ cho đơn từ 100.000đ khi quét mã JayT tại quán',
    ngoai_le: [{ ngay: '2027-02-06', dong_cua: true, ly_do: 'Nghỉ Mùng 1 Tết' }],
    photos: [makeSourcedPhoto('dn-01')],
  });

  const res = migrateLegacyVenues([venue], { now: FIXED_NOW });
  assert.equal(res.venues.length, 1);
  assert.equal(res.venue_dishes.length, 3);
  assert.equal(res.venue_photos.length, 1);
  assert.equal(res.errors.length, 0);

  const v = res.venues[0];
  assert.equal(v.id, 'dn-01');
  assert.equal(v.place_id, 'ChIJ_DN_01');
  assert.equal(v.ten_cu, 'Mì Quảng Bà Bảy cũ');
  assert.equal(v.doi_tac, 1);
  assert.equal(v.du_chuan, 1);
  assert.equal(v.trang_thai, 'cho_duyet');
  assert.ok(v.periods_json.includes('0700'));
  assert.ok(v.ngoai_le_json.includes('2027-02-06'));
  assert.equal(res.venue_photos[0].trang_thai, 'da_duyet');
});

test('02. Chuyen 76 quan cu voi 8 anh that co nguon: 0 quan bi mat anh co nguon', () => {
  const legacy76 = [];
  for (let i = 1; i <= 76; i += 1) {
    const id = `dn-${String(i).padStart(2, '0')}`;
    const photos = i <= 8 ? [makeSourcedPhoto(id)] : [];
    legacy76.push(makeValidVenue(i, { photos }));
  }

  const res = migrateLegacyVenues(legacy76, { now: FIXED_NOW });
  assert.equal(res.stats.inputCount, 76);
  assert.equal(res.stats.migratedVenues, 76);
  assert.equal(res.stats.venuesWithSourcedPhotoInput, 8);
  assert.equal(res.stats.venuesWithSourcedPhotoPreserved, 8);
  assert.equal(res.stats.photosPreserved, 8);
  assert.equal(res.stats.sourcedPhotosLost, 0);
  assert.equal(res.stats.duChuanCount, 8);

  for (let i = 1; i <= 8; i += 1) {
    const expectedId = `dn-${String(i).padStart(2, '0')}`;
    const found = res.venue_photos.find((p) => p.venue_id === expectedId);
    assert.ok(found, `Khong duoc mat anh cua quan ${expectedId}`);
    assert.equal(found.trang_thai, 'da_duyet');
    assert.equal(found.nguon, 'tu_chup');
  }
});

test('03. Chong tao quan trung id (ca khop nguyen ban lan du khoang trang)', () => {
  const v1 = makeValidVenue(1, { photos: [makeSourcedPhoto('dn-01')] });
  const v1DupExact = makeValidVenue(1, { ten: 'Bản trùng 1' });
  const v1DupSpaces = makeValidVenue(1, { id: '  dn-01  ', ten: 'Bản trùng 2' });
  const v2 = makeValidVenue(2);

  const res = migrateLegacyVenues([v1, v1DupExact, v1DupSpaces, v2], { now: FIXED_NOW });
  assert.equal(res.venues.length, 2);
  assert.equal(res.stats.duplicatesSkipped, 2);
  assert.equal(res.venues[0].ten, 'Quán Mì Quảng Số 01');
  const dupWarnings = res.warnings.filter((w) => w.code === 'DUPLICATE_VENUE_ID');
  assert.equal(dupWarnings.length, 2);
});

test('04. Chong trung place_id giua 2 quan khac id de tranh vo rang buoc UNIQUE', () => {
  const v1 = makeValidVenue(1, { place_id: 'ChIJ_SHARED_999' });
  const v2 = makeValidVenue(2, { place_id: 'ChIJ_SHARED_999' });

  const res = migrateLegacyVenues([v1, v2], { now: FIXED_NOW });
  assert.equal(res.venues.length, 2);
  assert.equal(res.venues[0].place_id, 'ChIJ_SHARED_999');
  assert.equal(res.venues[1].place_id, null);
  assert.ok(res.warnings.some((w) => w.code === 'DUPLICATE_PLACE_ID' && w.venue_id === 'dn-02'));
});

test('05. Anh thieu truong nguon bat buoc khong chen len ke, dua vao hang cho va bao canh bao', () => {
  const v1 = makeValidVenue(1, {
    photos: [
      makeSourcedPhoto('dn-01', 'bad1', { nguon: 'google_scrape' }),
      makeSourcedPhoto('dn-01', 'bad2', { tac_gia: '', giay_phep: '' }),
      makeSourcedPhoto('dn-01', 'bad3', { bang_chung_path: '   ' }),
    ],
  });

  const res = migrateLegacyVenues([v1], { now: FIXED_NOW });
  assert.equal(res.venue_photos.length, 0);
  assert.equal(res.photoQueue.length, 3);
  assert.equal(res.venues[0].du_chuan, 0);
  const missingSourceWarnings = res.warnings.filter((w) => w.code === 'PHOTO_MISSING_SOURCE');
  assert.equal(missingSourceWarnings.length, 3);

  const md = formatPhotoQueueMarkdown(res.photoQueue);
  assert.ok(md.includes('dn-01'));
  assert.ok(md.includes('thieu_truong_nguon'));
});

test('06. Anh du 4 truong nhung thieu tep bang chung tren dia thi vao hang cho, anh du tep duoc giu nguyen', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'b8-mig-ev-'));
  try {
    const evidenceDir = path.join(tmpDir, 'bang-chung');
    fs.mkdirSync(evidenceDir, { recursive: true });
    fs.writeFileSync(path.join(evidenceDir, 'dn-01.jpg'), 'proof', 'utf8');

    const v1 = makeValidVenue(1, {
      photos: [makeSourcedPhoto('dn-01', '1', { bang_chung_path: 'dn-01.jpg' })],
    });
    const v2 = makeValidVenue(2, {
      photos: [makeSourcedPhoto('dn-02', '1', { bang_chung_path: 'dn-02-missing.jpg' })],
    });

    const res = migrateLegacyVenues([v1, v2], { evidenceDir, now: FIXED_NOW });
    assert.equal(res.venue_photos.length, 1);
    assert.equal(res.venue_photos[0].venue_id, 'dn-01');
    assert.equal(res.stats.sourcedPhotosLost, 0);
    assert.equal(res.photoQueue.length, 1);
    assert.equal(res.photoQueue[0].venue_id, 'dn-02');
    assert.ok(
      res.warnings.some((w) => w.code === 'PHOTO_EVIDENCE_FILE_MISSING' && w.venue_id === 'dn-02')
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('07. Quan thieu anh hoan toan bao canh bao VENUE_NO_PHOTO va giu du_chuan = 0', () => {
  const v = makeValidVenue(5, { photos: [] });
  const res = migrateLegacyVenues([v], { now: FIXED_NOW });
  assert.equal(res.venues[0].du_chuan, 0);
  assert.ok(res.warnings.some((w) => w.code === 'VENUE_NO_PHOTO' && w.venue_id === 'dn-05'));
});

test('08. Kiem tra gio mo cua periods: hop le (thuong, qua dem T7->CN, 24/7) va sai khuon', () => {
  assert.equal(
    validatePeriods([{ open: { day: 6, time: '1800' }, close: { day: 0, time: '0200' } }]).valid,
    true
  );
  assert.equal(validatePeriods([{ open: { day: 0, time: '0000' } }]).valid, true);

  // Sai: cung ngay ma close <= open
  assert.equal(
    validatePeriods([{ open: { day: 3, time: '1800' }, close: { day: 3, time: '0200' } }]).valid,
    false
  );
  // Sai: ngay ngoai 0..6, gio > 2359, JSON hong, mang rong
  assert.equal(
    validatePeriods([{ open: { day: 7, time: '0800' }, close: { day: 7, time: '1700' } }]).valid,
    false
  );
  assert.equal(
    validatePeriods([{ open: { day: 1, time: '2560' }, close: { day: 1, time: '2300' } }]).valid,
    false
  );
  assert.equal(validatePeriods('{not-json').valid, false);
  assert.equal(validatePeriods([]).valid, false);

  const vBadHours = makeValidVenue(9, {
    periods: [{ open: { day: 3, time: '1800' }, close: { day: 3, time: '0200' } }],
    photos: [makeSourcedPhoto('dn-09')],
  });
  const res = migrateLegacyVenues([vBadHours], { now: FIXED_NOW });
  assert.equal(res.venues[0].periods_json, null);
  assert.equal(res.venues[0].du_chuan, 0);
  assert.ok(res.warnings.some((w) => w.code === 'INVALID_PERIODS' && w.venue_id === 'dn-09'));
});

test('09. recomputeDuChuan kiem du 6 dieu kien (so mon, han kiem 90 ngay, phieu bao sai mo)', () => {
  const baseVenue = {
    id: 'dn-10',
    quan: 'Sơn Trà',
    lat: 16.07,
    lng: 108.24,
    periods_json: JSON.stringify([{ open: { day: 1, time: '0700' }, close: { day: 1, time: '2100' } }]),
    lan_kiem: '2026-11-25',
  };
  const validPhotos = [{ ...makeSourcedPhoto('dn-10'), trang_thai: 'da_duyet' }];
  const threeDishes = [
    { ten_mon: 'Món 1', gia_vnd: 25000 },
    { ten_mon: 'Món 2', gia_vnd: 30000 },
    { ten_mon: 'Món 3', gia_vnd: 35000 },
  ];

  // Duoi 3 mon
  const rFewDishes = recomputeDuChuan(baseVenue, {
    photos: validPhotos,
    dishes: threeDishes.slice(0, 2),
    reports: [],
    now: FIXED_NOW,
  });
  assert.equal(rFewDishes.du_chuan, 0);
  assert.ok(rFewDishes.missing.includes('duoi_3_mon_co_gia'));

  // Qua han kiem > 90 ngay
  const rStale = recomputeDuChuan(
    { ...baseVenue, lan_kiem: '2026-08-01' },
    { photos: validPhotos, dishes: threeDishes, reports: [], now: FIXED_NOW }
  );
  assert.equal(rStale.du_chuan, 0);
  assert.ok(rStale.missing.includes('qua_han_kiem_90_ngay'));

  // Con phieu bao sai dang mo
  const rOpenReport = recomputeDuChuan(baseVenue, {
    photos: validPhotos,
    dishes: threeDishes,
    reports: [{ xu_ly: 'mo' }],
    now: FIXED_NOW,
  });
  assert.equal(rOpenReport.du_chuan, 0);
  assert.ok(rOpenReport.missing.includes('con_phieu_bao_sai_mo'));

  // Phieu bao sai da dong -> dat du_chuan = 1
  const rPass = recomputeDuChuan(baseVenue, {
    photos: validPhotos,
    dishes: threeDishes,
    reports: [{ xu_ly: 'da_sua' }],
    now: FIXED_NOW,
  });
  assert.equal(rPass.du_chuan, 1);
  assert.deepEqual(rPass.missing, []);
});

test('10. Xu ly an toan dau vao null/undefined/mang rong va loai quan sai toa do Da Nang', () => {
  for (const emptyInput of [null, undefined, [], { venues: [] }]) {
    const r = migrateLegacyVenues(emptyInput, { now: FIXED_NOW });
    assert.equal(r.venues.length, 0);
    assert.equal(r.stats.migratedVenues, 0);
    assert.equal(r.stats.sourcedPhotosLost, 0);
  }

  const outOfBounds = makeValidVenue(11, { lat: 21.0285, lng: 105.8542 });
  const missingName = makeValidVenue(12, { ten: '   ' });
  const res = migrateLegacyVenues([outOfBounds, missingName], { now: FIXED_NOW });
  assert.equal(res.venues.length, 0);
  assert.equal(res.stats.invalidVenuesSkipped, 2);
  assert.ok(res.errors.some((e) => e.code === 'INVALID_COORDS' && e.venue_id === 'dn-11'));
  assert.ok(res.errors.some((e) => e.code === 'MISSING_REQUIRED_FIELD' && e.venue_id === 'dn-12'));
});

test('11. Che do CLI --dry-run khong ghi bat ky tep nao ra dia', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'b8-mig-dry-'));
  try {
    const inputPath = path.join(tmpDir, 'legacy.json');
    const outSql = path.join(tmpDir, 'out', 'seed.sql');
    const outJson = path.join(tmpDir, 'out', 'snapshot.json');
    const outQueue = path.join(tmpDir, 'out', 'hang-cho-anh-cu.md');

    fs.writeFileSync(
      inputPath,
      JSON.stringify([
        makeValidVenue(1, { photos: [makeSourcedPhoto('dn-01')] }),
        makeValidVenue(2, { photos: [makeSourcedPhoto('dn-02', '1', { tac_gia: '' })] }),
      ]),
      'utf8'
    );

    let stdoutBuf = '';
    let stderrBuf = '';
    const out = runCli(
      [
        '--input',
        inputPath,
        '--out-sql',
        outSql,
        '--out-json',
        outJson,
        '--out-queue',
        outQueue,
        '--now',
        FIXED_NOW.toISOString(),
        '--dry-run',
      ],
      {
        stdout: { write: (s) => { stdoutBuf += s; } },
        stderr: { write: (s) => { stderrBuf += s; } },
      }
    );

    assert.equal(out.exitCode, 0);
    assert.equal(stderrBuf, '');
    assert.equal(out.dryRun, true);
    assert.deepEqual(out.writtenFiles, []);
    assert.equal(fs.existsSync(outSql), false);
    assert.equal(fs.existsSync(outJson), false);
    assert.equal(fs.existsSync(outQueue), false);

    const parsed = JSON.parse(stdoutBuf);
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.stats.migratedVenues, 2);
    assert.equal(parsed.stats.sourcedPhotosLost, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('12. Che do CLI ghi thuc (khong --dry-run) tao du tep SQL, snapshot JSON va hang cho anh', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'b8-mig-write-'));
  try {
    const inputPath = path.join(tmpDir, 'legacy.json');
    const outSql = path.join(tmpDir, 'dist', 'seed.sql');
    const outJson = path.join(tmpDir, 'dist', 'snapshot.json');
    const outQueue = path.join(tmpDir, 'dist', 'hang-cho-anh-cu.md');

    fs.writeFileSync(
      inputPath,
      JSON.stringify([
        makeValidVenue(1, { photos: [makeSourcedPhoto('dn-01')] }),
        makeValidVenue(2, { photos: [makeSourcedPhoto('dn-02', '1', { giay_phep: '' })] }),
      ]),
      'utf8'
    );

    let stdoutBuf = '';
    const out = runCli(
      [
        '--input',
        inputPath,
        '--out-sql',
        outSql,
        '--out-json',
        outJson,
        '--out-queue',
        outQueue,
        '--now',
        FIXED_NOW.toISOString(),
      ],
      {
        stdout: { write: (s) => { stdoutBuf += s; } },
        stderr: { write: () => {} },
      }
    );

    assert.equal(out.exitCode, 0);
    assert.equal(out.writtenFiles.length, 3);
    assert.equal(fs.existsSync(outSql), true);
    assert.equal(fs.existsSync(outJson), true);
    assert.equal(fs.existsSync(outQueue), true);

    const snapshot = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    assert.equal(snapshot.venues.length, 2);
    assert.equal(snapshot.venue_photos.length, 1);
    assert.ok(fs.readFileSync(outSql, 'utf8').includes('INSERT OR IGNORE INTO venues'));
    assert.ok(fs.readFileSync(outQueue, 'utf8').includes('dn-02'));
    assert.equal(JSON.parse(stdoutBuf).dryRun, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('13. Tep migrations/0001_b8_venues.sql hop le cu phap SQLite/D1 va du 4 bang + 7 chi muc', async () => {
  const sql = fs.readFileSync(MIGRATION_SQL_PATH, 'utf8');

  const expectedTables = ['venues', 'venue_dishes', 'venue_photos', 'venue_reports'];
  for (const tbl of expectedTables) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS\\s+${tbl}\\s*\\(`));
  }

  const expectedIndexes = [
    'idx_venues_ke',
    'idx_venues_lan_kiem',
    'idx_venue_dishes_venue',
    'idx_venue_photos_venue_status',
    'idx_venue_photos_phash',
    'idx_venue_reports_venue_open',
    'uq_venue_reports_user_open',
  ];
  for (const idx of expectedIndexes) {
    assert.match(sql, new RegExp(`CREATE (?:UNIQUE )?INDEX IF NOT EXISTS\\s+${idx}\\b`));
  }

  assert.ok(sql.includes("WHERE xu_ly IN ('mo', 'dang_kiem')"));
  assert.ok(!/\bBEGIN\s+TRANSACTION\b/i.test(sql));

  // Kiem tra can bang ngoac don va dau nhay don ngoai dong chu thich
  const stripped = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  let parenDepth = 0;
  let inSingleQuote = false;
  for (let i = 0; i < stripped.length; i += 1) {
    const ch = stripped[i];
    if (ch === "'") {
      if (inSingleQuote && stripped[i + 1] === "'") {
        i += 1;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }
    if (!inSingleQuote) {
      if (ch === '(') parenDepth += 1;
      if (ch === ')') parenDepth -= 1;
      assert.ok(parenDepth >= 0, 'Ngoac dong thua trong SQL');
    }
  }
  assert.equal(inSingleQuote, false, 'Dau nhay don chua dong trong SQL');
  assert.equal(parenDepth, 0, 'Ngoac mo va dong khong can bang trong SQL');

  // Neu chay tren Node >= 22.5 co node:sqlite thi thuc thi truc tiep tren SQLite bo nho
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(sql);
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all()
        .map((r) => r.name)
        .sort();
      assert.deepEqual(tables, [...expectedTables].sort());
    } finally {
      db.close();
    }
  } catch (err) {
    if (err?.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw err;
  }
});

test('14. SQL INSERT sinh ra escape dung dau nhay don, dung thu tu khoa ngoai va chay duoc tren SQLite', async () => {
  const venue = makeValidVenue(1, {
    ten: "Quán Mì Quảng Bà Bảy's",
    photos: [makeSourcedPhoto('dn-01')],
    reports: [
      {
        user_hash: 'u_abc123',
        loai: 'sai_gio',
        ts: '2026-11-10T10:00:00Z',
        xu_ly: 'da_sua',
        xac_minh: 'quan',
        ghi_chu: "Chủ quán xác nhận 'đổi giờ'",
        closed_at: '2026-11-10T15:00:00Z',
      },
    ],
  });

  const res = migrateLegacyVenues([venue], { now: FIXED_NOW });
  const insertSql = generateInsertSql(res);

  assert.ok(insertSql.includes("'Quán Mì Quảng Bà Bảy''s'"));
  assert.ok(!/\bBEGIN\s+TRANSACTION\b/i.test(insertSql));

  const posVenue = insertSql.indexOf('INSERT OR IGNORE INTO venues');
  const posDish = insertSql.indexOf('INSERT INTO venue_dishes');
  const posPhoto = insertSql.indexOf('INSERT OR IGNORE INTO venue_photos');
  const posReport = insertSql.indexOf('INSERT OR IGNORE INTO venue_reports');
  assert.ok(posVenue >= 0 && posDish > posVenue && posPhoto > posVenue && posReport > posVenue);

  try {
    const { DatabaseSync } = await import('node:sqlite');
    const ddlSql = fs.readFileSync(MIGRATION_SQL_PATH, 'utf8');
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(ddlSql);
      db.exec(insertSql);
      assert.equal(db.prepare('SELECT count(*) AS c FROM venues').get().c, 1);
      assert.equal(db.prepare('SELECT count(*) AS c FROM venue_dishes').get().c, 3);
      assert.equal(db.prepare('SELECT count(*) AS c FROM venue_photos').get().c, 1);
      assert.equal(db.prepare('SELECT count(*) AS c FROM venue_reports').get().c, 1);
      assert.equal(
        db.prepare('SELECT ten FROM venues WHERE id = ?').get('dn-01').ten,
        "Quán Mì Quảng Bà Bảy's"
      );
    } finally {
      db.close();
    }
  } catch (err) {
    if (err?.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw err;
  }
});
