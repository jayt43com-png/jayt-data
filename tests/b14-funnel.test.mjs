import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  VALID_FROM_LIST,
  VALID_FROM_SET,
  MAX_WRITES_PER_1000_EVENTS,
  MAX_PARAMS_PER_STATEMENT,
  normalizeFrom,
  normalizeEvent,
  aggregateFunnelEvents,
  buildFunnelUpsertStatements,
  writeFunnelEvents,
  createBatchWriter,
} from '../lib/b14-batch-writer.mjs';

const MIGRATION_PATH = fileURLToPath(
  new URL('../migrations/20261202_b14_funnel_daily.sql', import.meta.url)
);

function createMockD1({ failNextBatch = false } = {}) {
  const table = new Map();
  const executed = [];
  let shouldFail = failNextBatch;

  function applyStatement(sql, params) {
    const placeholders = sql.match(/\?\d+/g) ?? [];
    assert.equal(
      placeholders.length,
      params.length,
      'So placeholder phai khop dung so tham so bind'
    );
    assert.ok(
      params.length <= MAX_PARAMS_PER_STATEMENT,
      `Moi cau lenh D1 khong duoc vuot ${MAX_PARAMS_PER_STATEMENT} tham so`
    );
    assert.equal(params.length % 9, 0, 'Moi dong UPSERT phai co dung 9 tham so');

    for (let i = 0; i < params.length; i += 9) {
      const [ngay, buoc, su_kien, from_kenh, b, p, ref_share, ty_le_mau, dem] =
        params.slice(i, i + 9);
      const key = [ngay, buoc, su_kien, from_kenh, b, p, ref_share, ty_le_mau].join('|');
      const prev = table.get(key);
      if (prev) {
        prev.dem += dem;
      } else {
        table.set(key, {
          ngay,
          buoc,
          su_kien,
          from_kenh,
          b,
          p,
          ref_share,
          ty_le_mau,
          dem,
        });
      }
    }

    executed.push({ sql, params: [...params] });
  }

  return {
    executed,
    table,
    setFailNextBatch(flag) {
      shouldFail = Boolean(flag);
    },
    prepare(sql) {
      return {
        bind(...params) {
          return {
            sql,
            params,
            async run() {
              if (shouldFail) {
                shouldFail = false;
                throw new Error('D1_RUN_ERROR');
              }
              applyStatement(sql, params);
              return { success: true };
            },
          };
        },
      };
    },
    async batch(statements) {
      if (shouldFail) {
        shouldFail = false;
        throw new Error('D1_BATCH_ERROR');
      }
      const results = [];
      for (const st of statements) {
        applyStatement(st.sql, st.params);
        results.push({ success: true });
      }
      return results;
    },
    sumDem() {
      let total = 0;
      for (const row of table.values()) {
        total += row.dem;
      }
      return total;
    },
  };
}

test('1. Migration SQL hop le: dung 3 bang, co WITHOUT ROWID, PRIMARY KEY va index tranh full scan', () => {
  const sql = readFileSync(MIGRATION_PATH, 'utf8');
  const stripped = sql.replace(/--[^\n]*/g, '');

  // Kiem tra can bang dau ngoac
  let depth = 0;
  for (const ch of stripped) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    assert.ok(depth >= 0, 'Dau ngoac dong xuat hien truoc ngoac mo');
  }
  assert.equal(depth, 0, 'Dau ngoac trong tep migration khong can bang');

  // Dung 3 bang theo yeu cau
  const tables = [
    ...stripped.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)/gi),
  ].map((m) => m[1]);
  assert.deepEqual(tables, ['funnel_daily', 'return_daily', 'daily_salts']);

  // Co chi muc tranh full scan
  const indexes = [
    ...stripped.matchAll(
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\s+ON\s+([a-z_][a-z0-9_]*)\s*\(([^)]+)\)/gi
    ),
  ].map((m) => ({ name: m[1], table: m[2], cols: m[3].replace(/\s+/g, '') }));
  assert.equal(indexes.length, 4);
  assert.deepEqual(
    indexes.map((i) => `${i.table}:${i.cols}`),
    [
      'funnel_daily:ngay,buoc',
      'funnel_daily:ngay,from_kenh',
      'funnel_daily:ngay,b',
      'return_daily:from_kenh,ngay_dau',
    ]
  );

  // Tat ca 3 bang dung WITHOUT ROWID va tat ca lenh deu la DDL CREATE hop le
  const withoutRowidCount = (stripped.match(/WITHOUT\s+ROWID/gi) ?? []).length;
  assert.equal(withoutRowidCount, 3);

  const stmts = stripped
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  assert.equal(stmts.length, 7);
  for (const stmt of stmts) {
    assert.match(stmt, /^CREATE\s+(TABLE|INDEX)\s+IF\s+NOT\s+EXISTS\s+/i);
  }

  // Tat ca 10 cot ma batch writer ghi deu ton tai trong bang funnel_daily
  const funnelBlock = stmts[0];
  for (const col of [
    'ngay',
    'buoc',
    'su_kien',
    'from_kenh',
    'b',
    'p',
    'ref_share',
    'ty_le_mau',
    'dem',
    'cap_nhat_at',
  ]) {
    assert.match(funnelBlock, new RegExp(`\\b${col}\\b`));
  }
});

test('2. Chap nhan dung 12 gia tri from hop le va chuan hoa chu thuong/khoang trang', () => {
  assert.equal(VALID_FROM_LIST.length, 12);
  assert.equal(VALID_FROM_SET.size, 12);

  for (const source of VALID_FROM_LIST) {
    assert.equal(normalizeFrom(source), source);
    assert.equal(normalizeFrom(`  ${source.toUpperCase()}  `), source);
  }
});

test('3. Tu choi gia tri from khong hop le, null, undefined, rong, sai kieu va ngoai 12 nguon', () => {
  const invalidCases = [
    null,
    undefined,
    '',
    '   ',
    123,
    {},
    ['telegram'],
    'khac',
    'qa',
    'web',
    'tiktok',
    'instagram',
    "telegram'; DROP TABLE funnel_daily;--",
    'telegram OR 1=1',
  ];

  for (const bad of invalidCases) {
    assert.equal(normalizeFrom(bad), null, `Phai tu choi from=${String(bad)}`);
  }
});

test('4. Anh xa loi go from pho bien va suy luan referer Google an toan', () => {
  assert.equal(normalizeFrom('tele'), 'telegram');
  assert.equal(normalizeFrom('TG'), 'telegram');
  assert.equal(normalizeFrom('facebook'), 'fb');
  assert.equal(normalizeFrom('zl'), 'zalo');

  assert.equal(
    normalizeFrom('', {
      inferFromReferer: true,
      referer: 'https://www.google.com.vn/search?q=da+nang',
    }),
    'google'
  );
  assert.equal(
    normalizeFrom(null, {
      inferFromReferer: true,
      referer: 'https://evilgoogle.com/search',
    }),
    'truc_tiep'
  );
  assert.equal(
    normalizeFrom('', {
      inferFromReferer: true,
      referer: 'https://google.evil.com/fake',
    }),
    'truc_tiep'
  );
});

test('5. 1.000 su kien phan bo thuc te (36 to hop khoa) -> <= 50 luot ghi va SUM(dem) = 1000', async () => {
  const channels = ['telegram', 'zalo', 'fb', 'seo'];
  const eventTypes = ['phien_vao', 'xem_chi_tiet', 'go_click'];
  const blocks = ['hero', 'ke_mon', 've_ma'];

  const events = [];
  for (let i = 0; i < 1000; i += 1) {
    events.push({
      ngay: '2026-12-02',
      from: channels[i % channels.length],
      su_kien: eventTypes[Math.floor(i / channels.length) % eventTypes.length],
      b: blocks[Math.floor(i / (channels.length * eventTypes.length)) % blocks.length],
      p: 0,
      ref_share: 0,
      ty_le_mau: 1,
    });
  }

  const dbBatched = createMockD1();
  const resBatched = await writeFunnelEvents(dbBatched, events);
  assert.equal(resBatched.acceptedCount, 1000);
  assert.equal(resBatched.totalDem, 1000);
  assert.equal(resBatched.rowCount, 36);
  assert.equal(resBatched.writeCount, 4);
  assert.ok(resBatched.writeCount <= MAX_WRITES_PER_1000_EVENTS);
  assert.equal(resBatched.withinBudget, true);
  assert.equal(dbBatched.sumDem(), 1000);

  // Kiem ca che do 1 dong/lenh van dat 36 <= 50 luot ghi
  const dbSingle = createMockD1();
  const resSingle = await writeFunnelEvents(dbSingle, events, { rowsPerStatement: 1 });
  assert.equal(resSingle.writeCount, 36);
  assert.ok(resSingle.writeCount <= MAX_WRITES_PER_1000_EVENTS);
  assert.equal(dbSingle.sumDem(), 1000);
});

test('6. 1.000 su kien phan tan cao (400 to hop khoa) van <= 50 luot ghi va khong vuot 100 tham so/lenh', async () => {
  const channels = VALID_FROM_LIST.slice(0, 10);
  const eventTypes = ['phien_vao', 'xem_chi_tiet', 'chep_ma', 'go_click'];
  const blocks = [
    'hero',
    'ke_mon',
    've_ma',
    'an_choi',
    'phim',
    'tim_kiem',
    'tu_do',
    'canh_gia',
    'hoi_jayt',
    'gui_ban',
  ];

  const events = [];
  for (let i = 0; i < 1000; i += 1) {
    const combo = i % 400;
    const cIdx = combo % 10;
    const eIdx = Math.floor(combo / 10) % 4;
    const bIdx = Math.floor(combo / 40) % 10;
    events.push({
      ngay: '2026-12-02',
      from: channels[cIdx],
      su_kien: eventTypes[eIdx],
      b: blocks[bIdx],
    });
  }

  const db = createMockD1();
  const res = await writeFunnelEvents(db, events, { enforceBudget: true });
  assert.equal(res.rowCount, 400);
  assert.equal(res.writeCount, 40);
  assert.ok(res.writeCount <= MAX_WRITES_PER_1000_EVENTS);
  assert.equal(res.totalDem, 1000);
  assert.equal(db.sumDem(), 1000);
});

test('7. Chong SQL injection: chan payload doc hai va chi dung prepared bindings ?1..?N', async () => {
  const db = createMockD1();
  const injectionPayload = "'; DROP TABLE funnel_daily; --";

  const res = await writeFunnelEvents(db, [
    { from: `telegram${injectionPayload}`, su_kien: 'go_click', ngay: '2026-12-02' },
    { from: 'telegram', su_kien: `go_click${injectionPayload}`, ngay: '2026-12-02' },
    { from: 'telegram', su_kien: 'go_click', ngay: `2026-12-02${injectionPayload}` },
    {
      from: 'telegram',
      su_kien: 'go_click',
      ngay: '2026-12-02',
      b: `hero${injectionPayload}`,
      p: `1${injectionPayload}`,
    },
  ]);

  assert.equal(res.acceptedCount, 1);
  assert.equal(res.rejected.length, 3);
  assert.equal(res.writeCount, 1);

  const stmt = db.executed[0];
  assert.equal(stmt.sql.includes('DROP TABLE'), false);
  assert.equal(stmt.sql.includes('telegram'), false);
  assert.equal(stmt.sql.includes('go_click'), false);
  assert.equal(stmt.params[3], 'telegram');
  assert.equal(stmt.params[4], 'khac');
  assert.equal(stmt.params[5], 0);
});

test('8. Xu ly an toan du lieu thieu: null, undefined, mang rong va ban ghi loi xen ke', async () => {
  const db = createMockD1();

  for (const emptyInput of [null, undefined, [], 'not-an-array']) {
    const res = await writeFunnelEvents(db, emptyInput);
    assert.equal(res.writeCount, 0);
    assert.equal(res.acceptedCount, 0);
    assert.equal(res.totalDem, 0);
  }
  assert.equal(db.executed.length, 0);

  const mixedRes = await writeFunnelEvents(db, [
    null,
    undefined,
    {},
    { from: 'khac', su_kien: 'go_click', ngay: '2026-12-02' },
    { from: 'zalo', su_kien: 'go_click', ngay: '2026-12-02', dem: 3 },
  ]);
  assert.equal(mixedRes.acceptedCount, 1);
  assert.equal(mixedRes.totalDem, 3);
  assert.equal(mixedRes.rejected.length, 4);
  assert.equal(db.sumDem(), 3);
});

test('9. Chuan hoa b, p, ref_share, ty_le_mau va kiem tra khop buoc voi su_kien', () => {
  const ok = normalizeEvent({
    from_kenh: 'qr',
    su_kien: 'go_click',
    ngay: '2026-12-02',
    b: 'QR_BAN',
    p: '12',
    ref_share: true,
    ty_le_mau: 0.2,
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, {
    ngay: '2026-12-02',
    buoc: 4,
    su_kien: 'go_click',
    from_kenh: 'qr',
    b: 'qr_ban',
    p: 12,
    ref_share: 1,
    ty_le_mau: 0.2,
    dem: 1,
  });

  // Sai buoc so voi su_kien
  const mismatch = normalizeEvent({
    from: 'qr',
    buoc: 2,
    su_kien: 'go_click',
    ngay: '2026-12-02',
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, 'buoc_khong_khop_su_kien');

  // ty_le_mau ngoai (0, 1] bi tu choi
  for (const badRate of [0, -0.2, 1.5, Number.NaN]) {
    const r = normalizeEvent({
      from: 'qr',
      su_kien: 'go_click',
      ngay: '2026-12-02',
      ty_le_mau: badRate,
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'ty_le_mau_khong_hop_le');
  }

  // p ngoai 0..99 hoac kieu boolean duoc dua ve 0
  for (const badP of [-1, 100, 1.5, true, 'abc']) {
    const r = normalizeEvent({
      from: 'qr',
      su_kien: 'go_click',
      ngay: '2026-12-02',
      p: badP,
    });
    assert.equal(r.ok, true);
    assert.equal(r.value.p, 0);
  }
});

test('10. Kiem dinh ngay YYYY-MM-DD: chan ngay ao (2026-02-30) va tu tinh UTC+7 khi bo trong', () => {
  for (const badDate of ['2026-02-30', '2026-13-01', '02-12-2026', '2026/12/02']) {
    const res = normalizeEvent({ from: 'fb', su_kien: 'phien_vao', ngay: badDate });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'ngay_khong_hop_le');
  }

  // 2026-12-01T18:30:00Z tuong ung 2026-12-02 01:30:00 UTC+7
  const autoDate = normalizeEvent(
    { from: 'fb', su_kien: 'phien_vao' },
    { now: new Date('2026-12-01T18:30:00Z') }
  );
  assert.equal(autoDate.ok, true);
  assert.equal(autoDate.value.ngay, '2026-12-02');
});

test('11. createBatchWriter cong don qua nhieu dot flush va giu bo dem khi DB loi', async () => {
  const db = createMockD1();
  const writer = createBatchWriter(db, { defaultNgay: '2026-12-02' });

  writer.pushMany([
    { from: 'telegram', su_kien: 'go_click', b: 'ke_mon' },
    { from: 'telegram', su_kien: 'go_click', b: 'ke_mon' },
    { from: 'zalo', su_kien: 'phien_vao', b: 'hero' },
  ]);
  assert.equal(writer.pendingEventCount(), 3);
  assert.equal(writer.pendingRowCount(), 2);

  const first = await writer.flush();
  assert.equal(first.writeCount, 1);
  assert.equal(first.totalDem, 3);
  assert.equal(writer.pendingRowCount(), 0);
  assert.equal(db.sumDem(), 3);

  // Dot 2: gia lap DB loi -> khong nuot loi, giu nguyen bo dem de ghi lai
  writer.push({ from: 'telegram', su_kien: 'go_click', b: 'ke_mon', dem: 5 });
  db.setFailNextBatch(true);
  await assert.rejects(() => writer.flush(), /D1_BATCH_ERROR/);
  assert.equal(writer.pendingRowCount(), 1);
  assert.equal(db.sumDem(), 3);

  // Ghi lai thanh cong -> ON CONFLICT cong don dem thanh 3 + 5 = 8
  const retry = await writer.flush();
  assert.equal(retry.writeCount, 1);
  assert.equal(retry.totalDem, 5);
  assert.equal(writer.pendingRowCount(), 0);
  assert.equal(db.sumDem(), 8);
});

test('12. Bao loi ro rang khi thieu DB hop le hoac tham so rowsPerStatement sai mien', async () => {
  assert.throws(() => createBatchWriter(null), TypeError);
  await assert.rejects(() => writeFunnelEvents(null, []), TypeError);

  const { rows } = aggregateFunnelEvents([
    { from: 'seo', su_kien: 'phien_vao', ngay: '2026-12-02' },
  ]);
  assert.throws(() => buildFunnelUpsertStatements(rows, { rowsPerStatement: 0 }), RangeError);
  assert.throws(() => buildFunnelUpsertStatements(rows, { rowsPerStatement: 12 }), RangeError);
});
