import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

const {time} = createRequire(import.meta.url)('../reference/voucher-superhub-r24.js');
const MAX_AGE = 72 * 3600000;
const MAX_TEXT_LENGTH = 899;
const MAX_POST_LENGTH = 4095;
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
 if (!destination || (row.sourceUrl !== undefined || row.source_url !== undefined) && (!source || destination.href !== source.href)) return null;
 return {link:u.href, destination};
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
 const route = affiliate(row);
 const platform = short(row.platform ?? row.domain ?? (route?.destination.hostname === 'shopee.vn' ? 'Shopee' : route?.destination.hostname), 24);
 if (!platform || !route || row.active === false) return null;
 return {observed, platform, link:route.link, hasExpiry:end !== undefined && row.expiryKnown !== false};
}

function deal(row, now) {
 if (!row || typeof row !== 'object') return null;
 const proof = evidence(row, now), price = row.priceVnd ?? row.price_vnd ?? row.observedPrice;
 const title = short(row.title ?? row.name, 24);
 if (!proof || !positive(price) || !title || row.historical === true || row.commerceObservation?.referenceOnly === true) return null;
 return {...proof, text:title + ' · ' + money(price), identity:proof.link};
}

function coupon(row, now, shopOnly) {
 if (!row || typeof row !== 'object') return null;
 // liveCoupons/shopeeShopCoupons are the commerce API's already-filtered
 // publication lists (V2-118/V2-120). Do not duplicate their policy filter here.
 const proof = evidence(row, now), code = plain(row.code);
 const amount = row.discountValueVnd, percent = row.discountPercent;
 const minimum = row.minSpendVnd ?? row.minimumSpendVnd ?? row.customer_minimum_spend;
 if (!proof || !code || code.length > 40 || minimum != null && (!Number.isSafeInteger(minimum) || minimum < 0)) return null;
 let benefit;
 if (percent !== undefined && percent !== null) {
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent <= 0 || percent > 100) return null;
  if (amount !== undefined && amount !== null && !positive(amount)) return null;
  benefit = 'giảm ' + percent + '%' + (positive(amount) ? ', tối đa ' + money(amount) : '');
 } else {
  if (amount != null && !positive(amount)) return null;
  benefit = positive(amount) ? 'giảm ' + money(amount) : short(row.title, 48);
  if (!benefit) return null;
 }
 if (minimum != null) benefit += ' từ ' + money(minimum);
 if (!proof.hasExpiry) benefit += ' · hạn xem tại sàn';
 if (shopOnly || row.shopId || row.shop_id || row.shopOnly === true) benefit += ' · Chỉ áp cho shop này';
 return {...proof, text:code + ' · ' + benefit, identity:code + '|' + proof.link};
}

function rowText(item, includeUrl = true) {
 const label = item.text + ' · ' + item.platform + ' · ghi ' + stamp(item.observed);
 const link = item.link.replace(/[\\)]/g, '\\$&');
 return escapeMarkdown(label) + ' · [Mở](' + (includeUrl ? link : '') + ')';
}

export function buildDraft(snapshot, now = Date.now()) {
 if (!Number.isFinite(now)) throw Error('Giờ tạo bản nháp không hợp lệ.');
 if (!snapshot || snapshot.schema !== undefined && snapshot.schema !== 'jayt-studio-commerce-snapshot-v1' || !Array.isArray(snapshot.catalog?.items)) throw Error('Cần JSON commerce có catalog.items đúng; schema nếu có phải hợp lệ.');
 const deals = [...list(snapshot.liveDeals), ...snapshot.catalog.items].map(row => deal(row, now)).filter(Boolean);
 const coupons = [...list(snapshot.liveCoupons).map(row => coupon(row, now, false)),
  ...list(snapshot.shopeeShopCoupons).map(row => coupon(row, now, true))].filter(Boolean);
 const selected = [[], []], seen = [new Set(), new Set()];
 const render = (includeUrl = true) => [
  'Bản nháp ' + dateVN(now) + ' · chờ duyệt',
  'JayT · Mỗi ngày chọn đáng tiền.',
  'Deal · chưa gồm ship:', ...selected[0].map(item => rowText(item, includeUrl)),
  'Mã · xem điều kiện tại link:', ...selected[1].map(item => rowText(item, includeUrl)),
  ...(selected[0].length < 3 || selected[1].length < 2 ? ['Chưa đủ 3 deal, 2 mã hợp lệ trong giới hạn bài.'] : []),
  'Giờ Việt Nam. Nguồn: sàn qua AccessTrade.',
  'JayT có thể nhận hoa hồng từ liên kết tiếp thị.'
 ].map(line => selected.flat().some(item => rowText(item, includeUrl) === line) ? line : escapeMarkdown(line)).join('\n') + '\n';
 const remaining = [deals, coupons];
 // Alternate categories so long deal links do not crowd out every coupon.
 for (let slot = 0; slot < 3; slot++) {
  for (const i of [0, 1]) {
   if (selected[i].length >= (i === 0 ? 3 : 2)) continue;
   while (remaining[i].length) {
    const item = remaining[i].shift();
    if (seen[i].has(item.identity)) continue;
    seen[i].add(item.identity);
    selected[i].push(item);
    if (render(false).length > MAX_TEXT_LENGTH || render().length > MAX_POST_LENGTH) selected[i].pop();
    else break;
   }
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
