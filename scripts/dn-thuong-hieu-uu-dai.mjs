// 14/12: máy kiểm lại mỗi ngày ưu đãi thương hiệu ăn uống Đà Nẵng; 0 dòng hiện -> mã thoát 3.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gopTrangThai, homNay, hopLe, kiemMot} from '../lib/dn-thuong-hieu-uu-dai.mjs';

const DATA_PATH = fileURLToPath(new URL('../data/danang/thuong-hieu-uu-dai.json', import.meta.url));
const SO_PATH = fileURLToPath(new URL('../config/chuoi-go.json', import.meta.url));
const STATE_PATH = fileURLToPath(new URL('../state/out/thuong-hieu-uu-dai.json', import.meta.url));
const UA = 'Mozilla/5.0 (compatible; JayT-kiem-uu-dai/1.0)';
const TIMEOUT_MS = 20_000;
const DELAY_MS = 2_000;

const docJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const nghi = (ms) => new Promise((r) => setTimeout(r, ms));
const sachO = (s) => String(s || '-').replace(/[|\r\n]+/g, ' ').trim() || '-';

async function layTrang(url) {
 const res = await fetch(url, {
  headers: {
   'user-agent': UA,
   accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
   'accept-language': 'vi-VN,vi;q=0.9,en;q=0.8',
  },
  redirect: 'follow',
  signal: AbortSignal.timeout(TIMEOUT_MS),
 });
 if (res.status !== 200) {
  await res.body?.cancel?.().catch(() => {});
  return {status: res.status, text: ''};
 }
 return {status: res.status, text: await res.text()};
}

let data, soChuoi;
try {
 data = docJson(DATA_PATH);
 soChuoi = docJson(SO_PATH);
 if (!Array.isArray(data?.items) || !Array.isArray(soChuoi?.items)) {
  throw new Error('Thiếu mảng items trong tệp dữ liệu hoặc sổ chuoi-go');
 }
} catch (err) {
 console.error(`[LOI DU LIEU] ${err?.message || err}`);
 process.exit(1);
}

let trangThaiCu = null;
try {
 trangThaiCu = docJson(STATE_PATH);
} catch {
 trangThaiCu = null;
}

const hopLeItems = [];
for (const item of data.items) {
 const errs = hopLe(item, soChuoi);
 if (errs.length > 0) {
  console.error(`[BO MUC] ${item?.id || '(khong-id)'}: ${errs.join('; ')}`);
  continue;
 }
 hopLeItems.push(item);
}

const now = Date.now();
const checked_at = new Date(now).toISOString();
const ketQuaTho = [];
for (let i = 0; i < hopLeItems.length; i++) {
 if (i > 0) await nghi(DELAY_MS);
 const item = hopLeItems[i];
 const kq = await kiemMot(item, layTrang);
 ketQuaTho.push({item, kq});
}

const so_giu = ketQuaTho.filter((x) => x.kq.trang_thai === 'giu').length;
const daGop = gopTrangThai(trangThaiCu, ketQuaTho.map((x) => x.kq));
const banDoGop = new Map(daGop.map((x) => [x.id, x]));

const items = ketQuaTho.map(({item, kq}) => {
 const m = banDoGop.get(item.id) || kq;
 return {
  id: item.id,
  chuoi: item.chuoi,
  trang_thai: m.trang_thai,
  ly_do: m.ly_do || '',
  hom_nay: homNay(item, now),
  loi: item.loi,
  go: item.go,
  url_cu_the: item.url_cu_the,
 };
});

const so_hien = items.filter((x) => x.trang_thai === 'hien').length;
const so_an = items.filter((x) => x.trang_thai === 'an').length;
const out = {checked_at, so_hien, so_an, so_giu, items};

mkdirSync(dirname(STATE_PATH), {recursive: true});
writeFileSync(STATE_PATH, JSON.stringify(out, null, 2) + '\n', 'utf8');

const dong = [
 `### Ưu đãi thương hiệu ăn uống Đà Nẵng (${checked_at})`,
 '',
 `Hiện: **${so_hien}** | Ẩn: **${so_an}** | Giữ: **${so_giu}**`,
 '',
 '| id | trạng thái | hôm nay | lý do |',
 '| --- | --- | --- | --- |',
 ...items.map((x) => `| ${sachO(x.id)} | ${sachO(x.trang_thai)} | ${x.hom_nay ? 'có' : 'không'} | ${sachO(x.ly_do)} |`),
];
console.log(dong.join('\n'));

process.exit(so_hien >= 1 ? 0 : 3);
