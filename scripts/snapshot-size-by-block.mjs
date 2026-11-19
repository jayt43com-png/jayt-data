import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const MIB = 1024 * 1024;
const KIB = 1024;

// Cấu hình trần dung lượng (byte UTF-8 trên JSON chuẩn hóa).
// Trần tổng 5,5 MiB (5.767.168 byte) đồng nhất với PAYLOAD_MAX_BYTES trong scripts/build-snapshot.mjs.
export const DEFAULT_CONFIG = Object.freeze({
  tong_tran_byte: 5.5 * MIB,
  tran_mac_dinh_khoi_byte: 512 * KIB,
  tran_theo_khoi_byte: Object.freeze({
    deals: 1200 * KIB,
    'vouchers-shopee': 450 * KIB,
    'vouchers-tiktokshop': 350 * KIB,
    'vouchers-lazada': 350 * KIB,
    'vouchers-tiki': 350 * KIB,
    'vouchers-cellphones': 250 * KIB,
    'danang-places': 450 * KIB,
    'danang-cinemas': 300 * KIB,
    'danang-events': 250 * KIB,
    'danang-coffee': 250 * KIB,
    books: 450 * KIB,
    countdown11: 128 * KIB,
    'quick-picks': 250 * KIB,
    'my-cabinet': 64 * KIB,
    productDetails: 768 * KIB,
    listingOffers: 512 * KIB,
    swipeDecks: 512 * KIB,
    assistantCombos: 384 * KIB,
    copy: 384 * KIB,
    copyFields: 384 * KIB,
    voucherHub: 384 * KIB,
    bestCouponByBasket: 256 * KIB,
    themeCombos: 256 * KIB,
    stackAdvisor: 128 * KIB
  })
});

const compareCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function jsonUtf8Bytes(value) {
  const serialized = JSON.stringify(value);
  return serialized === undefined ? 0 : Buffer.byteLength(serialized, 'utf8');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isEmptyBlock(value) {
  if (value === null || value === undefined || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (isPlainObject(value)) {
    if (Array.isArray(value.items)) return value.items.length === 0;
    return Object.keys(value).length === 0;
  }
  return false;
}

function formatKeySegment(base, key) {
  const safe = /^[A-Za-z0-9_-]+$/.test(key);
  if (!base) return safe ? key : `[${JSON.stringify(key)}]`;
  return safe ? `${base}.${key}` : `${base}[${JSON.stringify(key)}]`;
}

function collectNestedKeySizes(root) {
  const entries = [];
  const walk = (node, path, isShelvesArray = false) => {
    if (Array.isArray(node)) {
      const usedShelfIds = new Set();
      for (let i = 0; i < node.length; i++) {
        const item = node[i];
        let childPath = `${path}[${i}]`;
        if (isShelvesArray && isPlainObject(item) && typeof item.id === 'string' && item.id.trim()) {
          const shelfId = item.id.trim();
          if (!usedShelfIds.has(shelfId)) {
            usedShelfIds.add(shelfId);
            childPath = formatKeySegment(path, shelfId);
            entries.push({khoa: childPath, byte: jsonUtf8Bytes(item)});
          }
        }
        if (item && typeof item === 'object') {
          walk(item, childPath, false);
        }
      }
      return;
    }
    if (isPlainObject(node)) {
      const keys = Object.keys(node).sort(compareCodePoint);
      for (const key of keys) {
        const child = node[key];
        if (child === undefined) continue;
        const childPath = formatKeySegment(path, key);
        entries.push({khoa: childPath, byte: jsonUtf8Bytes(child)});
        if (child && typeof child === 'object') {
          walk(child, childPath, path === '' && key === 'shelves');
        }
      }
    }
  };
  walk(root, '', false);
  return entries;
}

function resolveConfig(config = {}) {
  const tongTran = config.tong_tran_byte ?? DEFAULT_CONFIG.tong_tran_byte;
  const tranMacDinh = config.tran_mac_dinh_khoi_byte ?? DEFAULT_CONFIG.tran_mac_dinh_khoi_byte;
  if (!Number.isFinite(tongTran) || tongTran <= 0 || !Number.isFinite(tranMacDinh) || tranMacDinh <= 0) {
    throw Error('SNAPSHOT_SIZE_CONFIG_INVALID');
  }
  const merged = {...DEFAULT_CONFIG.tran_theo_khoi_byte, ...(config.tran_theo_khoi_byte ?? {})};
  for (const cap of Object.values(merged)) {
    if (!Number.isFinite(cap) || cap <= 0) throw Error('SNAPSHOT_SIZE_CONFIG_INVALID');
  }
  return {tong_tran_byte: tongTran, tran_mac_dinh_khoi_byte: tranMacDinh, tran_theo_khoi_byte: merged};
}

function extractBlocks(snapshot) {
  const blocks = new Map();
  const topKeys = Object.keys(snapshot).sort(compareCodePoint);
  for (const key of topKeys) {
    if (key === 'shelves' && Array.isArray(snapshot.shelves)) continue;
    if (snapshot[key] === undefined) continue;
    blocks.set(key, snapshot[key]);
  }
  if (Array.isArray(snapshot.shelves)) {
    for (let i = 0; i < snapshot.shelves.length; i++) {
      const shelf = snapshot.shelves[i];
      const rawId = isPlainObject(shelf) && typeof shelf.id === 'string' && shelf.id.trim() ? shelf.id.trim() : `shelves[${i}]`;
      const blockName = blocks.has(rawId) ? `shelves.${rawId}` : rawId;
      blocks.set(blockName, shelf);
    }
  }
  return blocks;
}

export function measureSnapshotSizeByBlock(snapshot, options = {}) {
  if (!isPlainObject(snapshot)) throw Error('SNAPSHOT_SIZE_INPUT_INVALID');
  const config = resolveConfig(options.config);
  const tongByte = jsonUtf8Bytes(snapshot);
  const blocks = extractBlocks(snapshot);

  const blockEntries = [...blocks.entries()].map(([khoi, value]) => {
    const byte = jsonUtf8Bytes(value);
    const tranByte = config.tran_theo_khoi_byte[khoi] ?? config.tran_mac_dinh_khoi_byte;
    return {
      khoi,
      byte,
      tran_byte: tranByte,
      vuot_tran: byte > tranByte,
      rong: isEmptyBlock(value)
    };
  }).sort((a, b) => b.byte - a.byte || compareCodePoint(a.khoi, b.khoi));

  const theoKhoi = {};
  for (const entry of blockEntries) {
    theoKhoi[entry.khoi] = {
      byte: entry.byte,
      tran_byte: entry.tran_byte,
      vuot_tran: entry.vuot_tran,
      rong: entry.rong
    };
  }

  const top10KhoaNang = collectNestedKeySizes(snapshot)
    .sort((a, b) => b.byte - a.byte || compareCodePoint(a.khoa, b.khoa))
    .slice(0, 10);

  const vuotTran = [];
  if (tongByte > config.tong_tran_byte) {
    vuotTran.push({
      loai: 'tong',
      khoi: '__tong__',
      byte: tongByte,
      tran_byte: config.tong_tran_byte,
      vuot_byte: tongByte - config.tong_tran_byte
    });
  }
  const blockBreaches = blockEntries
    .filter(entry => entry.vuot_tran)
    .map(entry => ({
      loai: 'khoi',
      khoi: entry.khoi,
      byte: entry.byte,
      tran_byte: entry.tran_byte,
      vuot_byte: entry.byte - entry.tran_byte
    }))
    .sort((a, b) => b.vuot_byte - a.vuot_byte || compareCodePoint(a.khoi, b.khoi));
  vuotTran.push(...blockBreaches);

  return {
    tong_byte: tongByte,
    tong_mb: Number((tongByte / MIB).toFixed(4)),
    tong_tran_byte: config.tong_tran_byte,
    theo_khoi: theoKhoi,
    top10_khoa_nang: top10KhoaNang,
    vuot_tran: vuotTran
  };
}

export function formatSummary(report) {
  const top3 = Object.entries(report.theo_khoi)
    .sort((a, b) => b[1].byte - a[1].byte || compareCodePoint(a[0], b[0]))
    .slice(0, 3)
    .map(([khoi, info]) => `${khoi}=${info.byte}B`)
    .join(', ');
  return `snapshot-size-by-block: ${report.tong_mb} MB (${report.tong_byte} B); top3: ${top3 || 'không có khối'}; vượt trần: ${report.vuot_tran.length}`;
}

export async function runSnapshotSizeByBlock({
  root = '.',
  snapshot,
  snapshotFile = resolve(root, 'src/site-snapshot.json'),
  outputFile = resolve(root, 'state/out/snapshot-size-by-block.json'),
  config
} = {}) {
  const data = snapshot ?? JSON.parse(await readFile(snapshotFile, 'utf8'));
  const report = measureSnapshotSizeByBlock(data, {config});
  await mkdir(dirname(outputFile), {recursive: true});
  await writeFile(outputFile + '.tmp', JSON.stringify(report, null, 2) + '\n');
  await rename(outputFile + '.tmp', outputFile);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = {};
    const keys = {'--input': 'snapshotFile', '--output': 'outputFile', '--root': 'root'};
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
      const key = keys[args[i]];
      const value = args[++i];
      if (!key || !value || value.startsWith('--') || Object.hasOwn(options, key)) {
        throw Error('SNAPSHOT_SIZE_ARGUMENT_INVALID');
      }
      options[key] = value;
    }
    const report = await runSnapshotSizeByBlock(options);
    console.log(formatSummary(report));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
