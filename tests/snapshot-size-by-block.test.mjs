import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {
  DEFAULT_CONFIG,
  jsonUtf8Bytes,
  measureSnapshotSizeByBlock,
  runSnapshotSizeByBlock,
  formatSummary
} from '../scripts/snapshot-size-by-block.mjs';

test('khối rỗng: snapshot rỗng, kệ rỗng và khối rỗng -> đo đúng byte UTF-8 và không lỗi', () => {
  const emptySnapshot = measureSnapshotSizeByBlock({});
  assert.equal(emptySnapshot.tong_byte, 2);
  assert.deepEqual(emptySnapshot.theo_khoi, {});
  assert.deepEqual(emptySnapshot.top10_khoa_nang, []);
  assert.deepEqual(emptySnapshot.vuot_tran, []);

  const snapshot = {
    schema: 'site-snapshot-v1',
    shelves: [
      {id: 'deals', title: 'Deal đáng tiền', status: 'EMPTY', emptyReason: 'Chưa có dữ liệu', items: []},
      {id: 'books', title: 'Sách', status: 'EMPTY', emptyReason: 'Chưa có dữ liệu', items: []}
    ],
    productDetails: [],
    copy: {},
    emptyNote: ''
  };
  const report = measureSnapshotSizeByBlock(snapshot);
  assert.equal(report.tong_byte, jsonUtf8Bytes(snapshot));
  assert.equal(report.theo_khoi.deals.rong, true);
  assert.equal(report.theo_khoi.deals.byte, jsonUtf8Bytes(snapshot.shelves[0]));
  assert.equal(report.theo_khoi.books.rong, true);
  assert.equal(report.theo_khoi.productDetails.byte, 2);
  assert.equal(report.theo_khoi.productDetails.rong, true);
  assert.equal(report.theo_khoi.copy.byte, 2);
  assert.equal(report.theo_khoi.copy.rong, true);
  assert.equal(report.theo_khoi.emptyNote.byte, 2);
  assert.equal(report.theo_khoi.emptyNote.rong, true);
  assert.deepEqual(report.vuot_tran, []);
});

test('ký tự có dấu: tính đúng byte UTF-8 cho tiếng Việt thay vì đếm độ dài chuỗi', () => {
  const vietnamese = 'Cà phê sữa đá Đà Nẵng — ưu đãi đặc biệt cuối tuần';
  const snapshot = {
    shelves: [
      {
        id: 'danang-coffee',
        title: 'Cà phê',
        status: 'READY',
        items: [{id: 'local:cf-1', title: vietnamese}]
      }
    ]
  };
  const serializedShelf = JSON.stringify(snapshot.shelves[0]);
  const expectedUtf8Bytes = Buffer.byteLength(serializedShelf, 'utf8');
  assert.ok(expectedUtf8Bytes > serializedShelf.length);

  const report = measureSnapshotSizeByBlock(snapshot);
  assert.equal(report.theo_khoi['danang-coffee'].byte, expectedUtf8Bytes);
  assert.equal(report.tong_byte, Buffer.byteLength(JSON.stringify(snapshot), 'utf8'));
  const titleEntry = report.top10_khoa_nang.find(item => item.khoa === 'shelves.danang-coffee.items[0].title');
  assert.ok(titleEntry);
  assert.equal(titleEntry.byte, Buffer.byteLength(JSON.stringify(vietnamese), 'utf8'));
});

test('khối vượt trần: báo đúng khối vượt ngân sách và không cắt hay sửa snapshot gốc', () => {
  const heavyText = 'Ưu đãi Đà Nẵng '.repeat(60);
  const frozenItem = Object.freeze({id: 'shopee:1', title: heavyText});
  const frozenShelf = Object.freeze({id: 'deals', title: 'Deal đáng tiền', status: 'READY', items: Object.freeze([frozenItem])});
  const snapshot = Object.freeze({
    schema: 'site-snapshot-v1',
    shelves: Object.freeze([frozenShelf])
  });
  const beforeJson = JSON.stringify(snapshot);

  const report = measureSnapshotSizeByBlock(snapshot, {
    config: {
      tong_tran_byte: 50000,
      tran_theo_khoi_byte: {deals: 200}
    }
  });

  assert.equal(JSON.stringify(snapshot), beforeJson);
  assert.equal(report.theo_khoi.deals.vuot_tran, true);
  assert.equal(report.theo_khoi.deals.tran_byte, 200);
  assert.equal(report.vuot_tran.length, 1);
  assert.deepEqual(report.vuot_tran[0], {
    loai: 'khoi',
    khoi: 'deals',
    byte: report.theo_khoi.deals.byte,
    tran_byte: 200,
    vuot_byte: report.theo_khoi.deals.byte - 200
  });
});

test('tổng vượt trần: từng khối dưới trần nhưng tổng vượt 5,5MB cấu hình -> báo loại tong', () => {
  const snapshot = {
    khoi_a: 'a'.repeat(180),
    khoi_b: 'b'.repeat(180),
    khoi_c: 'c'.repeat(180)
  };
  const report = measureSnapshotSizeByBlock(snapshot, {
    config: {
      tong_tran_byte: 400,
      tran_mac_dinh_khoi_byte: 300
    }
  });

  assert.equal(report.theo_khoi.khoi_a.vuot_tran, false);
  assert.equal(report.theo_khoi.khoi_b.vuot_tran, false);
  assert.equal(report.theo_khoi.khoi_c.vuot_tran, false);
  assert.equal(report.vuot_tran.length, 1);
  assert.deepEqual(report.vuot_tran[0], {
    loai: 'tong',
    khoi: '__tong__',
    byte: report.tong_byte,
    tran_byte: 400,
    vuot_byte: report.tong_byte - 400
  });
  assert.equal(DEFAULT_CONFIG.tong_tran_byte, 5.5 * 1024 * 1024);
});

test('khóa lồng nhau: top10_khoa_nang ghi nhận khóa sâu, đúng byte, tối đa 10 mục và sắp xếp ổn định', () => {
  const leafHeavy = 'Đà Nẵng '.repeat(80);
  const snapshot = {
    nested: {
      tang1: {
        tang2: {
          noi_dung: leafHeavy
        }
      }
    },
    shelves: [
      {
        id: 'books',
        title: 'Sách',
        status: 'READY',
        items: [
          {
            id: 'tiki:b1',
            meta: {mo_ta: 'Sách hay '.repeat(40)}
          }
        ]
      }
    ],
    tie_b: '1234567890',
    tie_a: '1234567890',
    extra_1: 'x',
    extra_2: 'x',
    extra_3: 'x',
    extra_4: 'x'
  };

  const report = measureSnapshotSizeByBlock(snapshot);
  assert.ok(report.top10_khoa_nang.length <= 10);
  assert.ok(report.top10_khoa_nang.some(entry => entry.khoa === 'nested.tang1.tang2.noi_dung'));
  assert.ok(report.top10_khoa_nang.some(entry => entry.khoa === 'shelves.books.items[0].meta.mo_ta'));

  const leafEntry = report.top10_khoa_nang.find(entry => entry.khoa === 'nested.tang1.tang2.noi_dung');
  assert.equal(leafEntry.byte, jsonUtf8Bytes(leafHeavy));

  for (let i = 1; i < report.top10_khoa_nang.length; i++) {
    const prev = report.top10_khoa_nang[i - 1];
    const curr = report.top10_khoa_nang[i];
    assert.ok(prev.byte > curr.byte || (prev.byte === curr.byte && prev.khoa < curr.khoa));
  }
});

test('chạy lần 2 không đổi: kết quả và tệp state/out/snapshot-size-by-block.json trùng khớp tuyệt đối', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jayt-snapshot-size-'));
  try {
    const snapshotFile = join(root, 'src', 'site-snapshot.json');
    const outputFile = join(root, 'state', 'out', 'snapshot-size-by-block.json');
    const fixtureSnapshot = {
      schema: 'site-snapshot-v1',
      generatedAt: '2026-11-19T00:00:00.000Z',
      fixtureOnly: true,
      shelves: [
        {id: 'deals', title: 'Deal đáng tiền', status: 'READY', items: [{id: 'shopee:1', title: 'Bình giữ nhiệt'}]},
        {id: 'vouchers-shopee', title: 'Voucher Shopee', status: 'EMPTY', items: []}
      ],
      copy: {hero: 'Tiết kiệm mỗi ngày'}
    };
    const originalText = JSON.stringify(fixtureSnapshot, null, 2) + '\n';
    await mkdir(join(root, 'src'), {recursive: true});
    await writeFile(snapshotFile, originalText);

    const first = await runSnapshotSizeByBlock({root});
    const text1 = await readFile(outputFile, 'utf8');

    const second = await runSnapshotSizeByBlock({root});
    const text2 = await readFile(outputFile, 'utf8');

    assert.deepEqual(second, first);
    assert.equal(text2, text1);
    assert.equal(text1.includes('\r'), false);
    assert.equal(text1.endsWith('\n'), true);
    assert.equal(await readFile(snapshotFile, 'utf8'), originalText);
    await assert.rejects(readFile(outputFile + '.tmp'), {code: 'ENOENT'});
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('đầu vào lỗi hoặc cấu hình sai: từ chối rõ ràng và giữ nguyên tệp báo cáo cũ', async () => {
  for (const invalid of [null, undefined, [], 'chuỗi', 123]) {
    assert.throws(() => measureSnapshotSizeByBlock(invalid), /SNAPSHOT_SIZE_INPUT_INVALID/);
  }
  assert.throws(
    () => measureSnapshotSizeByBlock({}, {config: {tong_tran_byte: 0}}),
    /SNAPSHOT_SIZE_CONFIG_INVALID/
  );
  assert.throws(
    () => measureSnapshotSizeByBlock({}, {config: {tran_theo_khoi_byte: {deals: -5}}}),
    /SNAPSHOT_SIZE_CONFIG_INVALID/
  );

  const root = await mkdtemp(join(tmpdir(), 'jayt-snapshot-size-err-'));
  try {
    const snapFile = join(root, 'snap.json');
    const outFile = join(root, 'out.json');
    await writeFile(snapFile, JSON.stringify({shelves: []}));
    await runSnapshotSizeByBlock({snapshotFile: snapFile, outputFile: outFile});
    const before = await readFile(outFile, 'utf8');

    await writeFile(snapFile, '{json-hong');
    await assert.rejects(runSnapshotSizeByBlock({snapshotFile: snapFile, outputFile: outFile}));
    assert.equal(await readFile(outFile, 'utf8'), before);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('cli: chạy độc lập trên src/site-snapshot.json hiện có và báo tổng MB cùng top 3 khối nặng nhất', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jayt-snapshot-size-cli-'));
  try {
    const repoSnapshotPath = fileURLToPath(new URL('../src/site-snapshot.json', import.meta.url));
    const scriptPath = fileURLToPath(new URL('../scripts/snapshot-size-by-block.mjs', import.meta.url));
    const outputFile = join(root, 'state', 'out', 'snapshot-size-by-block.json');
    const rawSnapshotBefore = await readFile(repoSnapshotPath, 'utf8');
    const parsedSnapshot = JSON.parse(rawSnapshotBefore);

    const run = spawnSync(process.execPath, [scriptPath, '--input', repoSnapshotPath, '--output', outputFile], {
      encoding: 'utf8',
      timeout: 10000
    });
    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /snapshot-size-by-block:/);
    assert.match(run.stdout, /MB/);
    assert.match(run.stdout, /top3:/);

    const report = JSON.parse(await readFile(outputFile, 'utf8'));
    assert.equal(report.tong_byte, jsonUtf8Bytes(parsedSnapshot));
    assert.ok(Object.keys(report.theo_khoi).length >= parsedSnapshot.shelves.length);
    assert.ok(report.top10_khoa_nang.length <= 10);
    assert.ok(Array.isArray(report.vuot_tran));
    assert.equal(formatSummary(report).includes('MB'), true);
    assert.equal(await readFile(repoSnapshotPath, 'utf8'), rawSnapshotBefore);

    const expectedTop3 = Object.entries(report.theo_khoi)
      .sort((a, b) => b[1].byte - a[1].byte || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .slice(0, 3);
    assert.equal(expectedTop3.length, 3);
    assert.ok(report.tong_byte > 0 && report.tong_mb > 0);
    assert.equal(run.stdout.trim(), formatSummary(report));
    assert.ok(run.stdout.includes(`${report.tong_mb} MB (${report.tong_byte} B)`));
    for (const [khoi, info] of expectedTop3) {
      assert.ok(run.stdout.includes(`${khoi}=${info.byte}B`));
    }
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});
