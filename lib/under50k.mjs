import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {prepareOffer, platformKey} from './fair-ranking.mjs';
import {listPriceEvidence, observedPrice} from './list-price-evidence.mjs';
import {auditPriceIntegrity} from './price-integrity-auditor.mjs';
import {legalAndBrandSafetyGate} from './legal-and-brand-safety-gate.mjs';
import {catalogHygiene, catalogRejection} from './catalog-hygiene-and-diversity.mjs';
import {sourceTime} from './data-window.mjs';

// Local queries over permitted partner feeds; never infer categories from price.
export function smallDealCategory(category) {
 const value = String(category ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
 return /(?:^|[^a-z])(?:phu kien|van phong pham|stationery|accessories|do an vat|snacks?|sach|books?)(?:[^a-z]|$)/.test(value);
}
export const under50Order = (a, b) => b.savingVnd - a.savingVnd || a.price - b.price || a.id.localeCompare(b.id);

export function selectUnder50k(records, options = {}) {
 const now = options.now ?? Date.now(), groups = new Map(), eligible = [];
 for (const row of records) {
  const id = platformKey(row) + ':' + row.id;
  const group = groups.get(id) ?? [];
  group.push(row); groups.set(id, group);
 }
 for (const [id, group] of groups) {
  if (group.some(row => !Number.isFinite(sourceTime(row.observed_at ?? row.observedAt)))) continue;
  group.sort((a, b) => sourceTime(b.observed_at ?? b.observedAt) - sourceTime(a.observed_at ?? a.observedAt));
  const row = group[0], captured = sourceTime(row.observed_at ?? row.observedAt);
  if (new Set(group.filter(r => sourceTime(r.observed_at ?? r.observedAt) === captured).map(r => JSON.stringify(r))).size > 1) continue;
  if (row.fixtureOnly && !options.allowFixtures || !smallDealCategory(row.category ?? row.category_name) || catalogRejection(row)) continue;
  if (!legalAndBrandSafetyGate(row, {...options, now}).eligible) continue;
  const prepared = prepareOffer(row, {...options, now});
  if (!prepared.record) continue;
  const record = prepared.record, price = observedPrice(record);
  if (!(price > 0 && price < 50000) || record.in_stock === false) continue;
  const evidence = record.discountEvidence ?? record.listingPriceEvidence;
  if (evidence && (evidence.basis != null && evidence.basis !== 'SAME_LISTING_SAME_OBSERVATION' ||
    ['id', 'item_id', 'product_id', 'seller_key', 'variant_key', 'spid'].some(key => evidence[key] != null && String(evidence[key]) !== String(record[key])))) continue;
  const proofOptions = {...options, now, priceObservations: (options.priceObservations ?? []).filter(point =>
   point.source_url === record.product_url || point.source_url === record.priceSource?.source_url)};
  const audit = auditPriceIntegrity(record, proofOptions);
  if (!audit.eligible) continue;
  const proof = listPriceEvidence(record, proofOptions);
  const original = proof.status === 'AVAILABLE';
  const min30 = audit.observationDays >= 7 && price <= audit.minSalePrice30d;
  if (!original && !min30) continue;
  const savingVnd = original ? proof.strikePrice - price : audit.minSalePrice30d - price;
  eligible.push({id, record, price, savingVnd, evidence: original ? 'original' : 'min30',
   reason: original ? `Bớt ${new Intl.NumberFormat('vi-VN').format(savingVnd)}đ so với giá sàn đang treo` : 'Bằng hoặc thấp hơn giá đáy 30 ngày · ít nhất 7 ngày quan sát'});
 }
 return catalogHygiene(eligible.sort(under50Order), {source: row => row.record, diversity: false}).records;
}

export function under50Ids(candidates, shelves, minimum = 8) {
 const visible = new Map(shelves.filter(s => ['deals', 'books'].includes(s.id)).flatMap(s => s.items).map(item => [item.id, item]));
 const ids = candidates.filter(row => {
  const item = visible.get(row.id);
  return item?.status === 'AVAILABLE' && item.goPath && item.priceVnd === row.price;
 }).map(row => row.id);
 return ids.length >= minimum ? ids : [];
}

export async function writeUnder50Report(snapshot, {root = '.', candidateIds = snapshot.under50k ?? [], reason = 'thiếu nguồn: chưa đủ 8 món có bằng chứng và affiliate đã kiểm'} = {}) {
 const directory = join(root, 'state');
 await mkdir(directory, {recursive: true});
 const items = snapshot.shelves.flatMap(s => s.items), ids = new Set(snapshot.under50k ?? []);
 const candidates = new Set(candidateIds);
 const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
 const counts = platforms.map(platform => `${platform}: ${snapshot.fixtureOnly ? 'fixture, không tính món thật' : new Set(items.filter(item => candidates.has(item.id) && item.platform === platform).map(item => item.id)).size}`);
 const report = ['# V2-313 · Dải dưới 50K', `Giờ kiểm: ${snapshot.generatedAt}`, ...counts,
  ids.size ? `Dải phát: ${ids.size} món.` : reason,
  'Không gọi mạng ở pha ngoại tuyến; chưa xác nhận tình trạng chặn IP Tiki/CellphoneS.',
  '', 'Tự động:',
  'buildSnapshot gọi selectUnder50k và under50Ids trong scripts/build-snapshot.mjs.',
  'feed-jobs.yml chạy cloud-feed-jobs.mjs theo cron mỗi giờ; cloud gọi runBuildSnapshot.',
  'Snapshot.under50k chứa id tham chiếu món; currentSnapshot lọc lại khi đọc API. Thiếu 8 món thì ẩn.',
  'Quay lui: bỏ truy vấn smallDealCategory và trường under50k, revert thay đổi bằng runner.',
  '', 'Tệp mới lib/under50k.mjs: truy vấn, cổng và chẩn đoán dùng chung; tests/under50k.test.mjs và fixture: kiểm hợp đồng.',
  'NGOÀI REPO: giao diện Studio đọc snapshot.under50k để dựng dải.',
  'Cần kiểm thật: số món theo sàn, nguồn bị chặn IP và tracking tới trang sàn ở kỳ có mạng.'];
 await writeFile(join(directory, 'V2-313.report.md'), report.join('\n') + '\n');
 const needsFile = join(directory, 'NEEDS_COVAN.md');
 let needs = '';
 try { needs = await readFile(needsFile, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 needs = needs.split('\n').filter(line => !line.startsWith('- V2-313:')).join('\n').trimEnd();
 if (!ids.size) needs += (needs ? '\n' : '') + '- V2-313: thiếu nguồn deal nhỏ; chưa đủ 8 món có bằng chứng và affiliate đã kiểm.';
 if (needs || !ids.size) await writeFile(needsFile, needs + '\n');
 else await writeFile(needsFile, '');
}
