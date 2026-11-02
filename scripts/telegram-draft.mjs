import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

const {time} = createRequire(import.meta.url)('../reference/voucher-superhub-r24.js');
const MAX_AGE = 72 * 3600000;
const MAX_LENGTH = 899;
const money = n => new Intl.NumberFormat('vi-VN').format(n) + '₫';
const positive = n => Number.isSafeInteger(n) && n > 0;
const plain = v => typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim() : '';
// Telegram MarkdownV2: keep provider text literal, including code and labels.
export const escapeMarkdown = v => String(v).replace(/[_*\[\]()~`>#+\-=|{}.!\\]/g, '\\$&');
const short = (v, max) => Array.from(plain(v)).slice(0, max).join('');
const dateVN = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const stamp = ms => {
 const s = new Date(ms + 7 * 3600000).toISOString();
 return s.slice(8, 10) + '/' + s.slice(5, 7) + ' ' + s.slice(11, 16);
};
const list = value => Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : [];

function https(value) {
 if (typeof value !== 'string' || /[\s\u0000-\u001f]/.test(value)) return null;
 try {
  const u = new URL(value);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port ? u : null;
 } catch { return null; }
}

function affiliate(row) {
 const u = https(row.affiliateUrl ?? row.affiliate_url);
 if (!u || u.hostname !== 'go.isclix.com' || !/^\/deep_link\/[a-z0-9]+(?:\/\d+)?$/i.test(u.pathname)) return null;
 if (u.hash || u.searchParams.getAll('url').length !== 1 || [...u.searchParams.keys()].some(k => k !== 'url')) return null;
 const destination = https(u.searchParams.get('url'));
 const source = https(row.sourceUrl ?? row.source_url);
 if (!destination || !source || destination.href !== source.href) return null;
 return u.href;
}

function evidence(row, now) {
 const observed = time(row.observedAt ?? row.observed_at ?? row.checkedAt);
 if (!Number.isFinite(observed) || observed > now || now - observed > MAX_AGE) return null;
 const updated = row.sourceUpdatedAt !== undefined ? row.sourceUpdatedAt : row.source_updated_at;
 if (updated !== undefined) {
  const ms = time(updated);
  if (!Number.isFinite(ms) || ms > now || now - ms > MAX_AGE) return null;
 }
 const end = row.expiresAt !== undefined ? row.expiresAt : row.expires_at !== undefined ? row.expires_at : row.validUntil !== undefined ? row.validUntil : row.conservative_time_window?.stop_display_at;
 if (end !== undefined && (!Number.isFinite(time(end)) || time(end) <= now)) return null;
 const start = row.startsAt !== undefined ? row.startsAt : row.starts_at !== undefined ? row.starts_at : row.conservative_time_window?.not_before;
 if (start !== undefined && (!Number.isFinite(time(start)) || time(start) > now)) return null;
 const platform = short(row.platform ?? row.domain, 16);
 const link = affiliate(row);
 if (!platform || !link || row.active === false) return null;
 return {observed, platform, link, hasExpiry:end !== undefined};
}

function deal(row, now) {
 if (!row || typeof row !== 'object') return null;
 const proof = evidence(row, now), price = row.priceVnd ?? row.price_vnd;
 const title = short(row.title ?? row.name, 24);
 if (!proof || !positive(price) || !title) return null;
 return {...proof, text:title + ' · ' + money(price), identity:proof.link};
}

function coupon(row, now, shopOnly) {
 if (!row || typeof row !== 'object') return null;
 // liveCoupons/shopeeShopCoupons are the commerce API's already-filtered
 // publication lists (V2-118/V2-120). Do not duplicate their policy filter here.
 const proof = evidence(row, now), code = plain(row.code);
 const amount = row.discountValueVnd, percent = row.discountPercent;
 const minimum = row.minSpendVnd ?? row.minimumSpendVnd ?? row.customer_minimum_spend;
 if (!proof?.hasExpiry || !code || code.length > 40 || !Number.isSafeInteger(minimum) || minimum < 0) return null;
 let benefit;
 if (percent !== undefined && percent !== null) {
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent <= 0 || percent > 100) return null;
  if (amount !== undefined && amount !== null && !positive(amount)) return null;
  benefit = 'giảm ' + percent + '%' + (positive(amount) ? ', tối đa ' + money(amount) : '');
 } else {
  if (!positive(amount)) return null;
  benefit = 'giảm ' + money(amount);
 }
 benefit += ' từ ' + money(minimum);
 if (shopOnly || row.shopId || row.shop_id || row.shopOnly === true) benefit += ' · Chỉ áp cho shop này';
 return {...proof, text:code + ' · ' + benefit, identity:code + '|' + proof.link};
}

function rowText(item) {
 const label = item.text + ' · ' + item.platform + ' · ghi ' + stamp(item.observed);
 const link = item.link.replace(/[\\)]/g, '\\$&');
 return escapeMarkdown(label) + ' · [Mở](' + link + ')';
}

export function buildDraft(snapshot, now = Date.now()) {
 if (!Number.isFinite(now)) throw Error('Giờ tạo bản nháp không hợp lệ.');
 if (snapshot?.schema !== 'jayt-studio-commerce-snapshot-v1' || !Array.isArray(snapshot.catalog?.items)) throw Error('Cần JSON commerce có schema và catalog.items đúng.');
 const deals = snapshot.catalog.items.map(row => deal(row, now)).filter(Boolean);
 const coupons = [...list(snapshot.liveCoupons).map(row => coupon(row, now, false)),
  ...list(snapshot.shopeeShopCoupons).map(row => coupon(row, now, true))].filter(Boolean);
 const selected = [[], []], seen = [new Set(), new Set()];
 const render = () => [
  'Bản nháp ' + dateVN(now) + ' · chờ duyệt',
  'JayT · Mỗi ngày chọn đáng tiền.',
  'Deal · chưa gồm ship:', ...selected[0].map(rowText),
  'Mã · xem điều kiện tại link:', ...selected[1].map(rowText),
  ...(selected[0].length < 3 || selected[1].length < 2 ? ['Chưa đủ 3 deal, 2 mã hợp lệ trong giới hạn bài.'] : []),
  'Giờ Việt Nam. Nguồn: sàn qua AccessTrade.',
  'JayT có thể nhận hoa hồng từ liên kết tiếp thị.'
 ].map(line => selected.flat().some(item => rowText(item) === line) ? line : escapeMarkdown(line)).join('\n') + '\n';
 for (const [i, rows] of [deals, coupons].entries()) {
  for (const item of rows) {
   if (selected[i].length >= (i === 0 ? 3 : 2)) break;
   if (seen[i].has(item.identity)) continue;
   seen[i].add(item.identity);
   selected[i].push(item);
   if (render().length > MAX_LENGTH) selected[i].pop();
  }
 }
 return render();
}

export async function writeDraft(inputFile, {now = Date.now(), directory = resolve('drafts')} = {}) {
 const snapshot = JSON.parse(await readFile(inputFile, 'utf8'));
 const text = buildDraft(snapshot, now);
 await mkdir(directory, {recursive:true});
 const output = join(directory, dateVN(now) + '.md');
 await writeFile(output, text, {encoding:'utf8', flag:'wx'});
 return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 if (process.argv.length !== 3) {
  console.error('Cách dùng: node scripts/telegram-draft.mjs <commerce.json>');
  process.exitCode = 1;
 } else {
  try { console.log('Đã tạo bản nháp: ' + await writeDraft(process.argv[2])); }
  catch { console.error('Không tạo được bản nháp: kiểm tra JSON, dữ liệu và file cùng ngày đã tồn tại.'); process.exitCode = 1; }
 }
}
