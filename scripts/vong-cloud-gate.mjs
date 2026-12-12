#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const DEFAULT_SQL = 'SELECT payload FROM site_snapshot_current WHERE id = 1';
export const DEFAULT_MAX_DROP_RATIO = 0.5;
export const DEFAULT_INBOX_MAX_AGE_HOURS = 6;
export const DEFAULT_SKIP_WINDOW_MINUTES = 50;
export const IP_BLOCKED_SOURCES = [
  'tiki-shock', 'tiktok-offers', 'lazada-offers',
  'community-deals', 'books-feed', 'lazada-catalog', 'lazada-books',
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HIDDEN_STATUSES = new Set(['hidden', 'draft', 'archived', 'deleted', 'expired', 'disabled', 'rejected', 'inactive']);
const GENERIC_SOURCES = new Set(['accesstrade', 'at', 'at-deep-deals', 'at-scan', 'inbox', 'manual', 'community', 'unknown']);
const DEAL_ARRAY_KEYS = ['deals', 'liveDeals', 'live_deals', 'visibleDeals', 'visible_deals', 'hotDeals', 'hot_deals', 'items', 'offers'];
const PLATFORM_MAP_KEYS = ['dealsByPlatform', 'deals_by_platform', 'byPlatform', 'by_platform', 'platforms', 'platformCounts', 'platform_counts', 'counts'];
const TS_KEYS = ['at', 'updatedAt', 'updated_at', 'generatedAt', 'generated_at', 'fetchedAt', 'fetched_at', 'syncedAt', 'synced_at', 'createdAt', 'created_at', 'timestamp', 'ts'];
const PLATFORM_ALIASES = [
  ['tiki', 'tiki'], ['shopee', 'shopee'], ['lazada', 'lazada'], ['cellphones', 'cellphones'],
  ['tiktok', 'tiktok'], ['sendo', 'sendo'], ['fptshop', 'fptshop'], ['thegioididong', 'tgdd'],
  ['dienmayxanh', 'dienmayxanh'], ['fahasa', 'fahasa'], ['pasgo', 'pasgo'], ['hasaki', 'hasaki'], ['chotot', 'chotot'],
];

export function isVisibleDeal(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.visible === false || item.isVisible === false || item.is_visible === false) return false;
  if (item.hidden === true || item.isHidden === true || item.is_hidden === true) return false;
  if (item.active === false || item.enabled === false || item.published === false) return false;
  if (item.deleted === true || item.expired === true || item.archived === true) return false;
  return !(typeof item.status === 'string' && HIDDEN_STATUSES.has(item.status.trim().toLowerCase()));
}

export function normalizePlatform(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'object') return normalizePlatform(raw.slug ?? raw.id ?? raw.code ?? raw.name ?? raw.domain ?? '');
  let text = String(raw).trim().toLowerCase();
  if (!text) return '';
  if (/^https?:\/\//.test(text)) {
    try {
      const u = new URL(text);
      const inner = u.searchParams.get('url') || u.searchParams.get('redirect') || u.searchParams.get('u');
      if (inner && /^https?:\/\//.test(inner)) {
        const innerPlat = normalizePlatform(inner);
        if (innerPlat && !GENERIC_SOURCES.has(innerPlat)) return innerPlat;
      }
      text = u.hostname.replace(/^www\./, '');
    } catch { return ''; }
  }
  if (text === 'cps') return 'cellphones';
  if (text === 'tgdd') return 'tgdd';
  if (text === 'dmx') return 'dienmayxanh';
  for (const [needle, canonical] of PLATFORM_ALIASES) {
    if (text === needle || text.includes(needle)) return canonical;
  }
  return text.replace(/^www\./, '').replace(/\.(com\.vn|vn|com|net|org|io)$/, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
}

function extractPlatform(deal) {
  const direct = [deal.platform, deal.san, deal.marketplace, deal.merchantSlug, deal.merchant_slug, deal.merchant, deal.merchantName, deal.merchant_name, deal.domain, deal.store, deal.shop];
  for (const v of direct) { const p = normalizePlatform(v); if (p && !GENERIC_SOURCES.has(p)) return p; }
  for (const v of [deal.url, deal.link, deal.productUrl, deal.product_url, deal.affiliateUrl, deal.affiliate_url]) {
    const p = normalizePlatform(v);
    if (p && !GENERIC_SOURCES.has(p) && !p.includes('isclix') && !p.includes('accesstrade')) return p;
  }
  for (const v of [deal.source, deal.provider, ...direct]) { const p = normalizePlatform(v); if (p) return p; }
  return 'unknown';
}

export function countVisibleDealsByPlatform(input) {
  const snap = typeof input === 'string' ? JSON.parse(input) : input;
  if (!snap || typeof snap !== 'object') throw new Error('Snapshot khong hop le');
  if (!Array.isArray(snap) && 'payload' in snap && Object.keys(snap).length === 1) return countVisibleDealsByPlatform(snap.payload);
  const countList = (arr) => arr.reduce((acc, item) => {
    // 11/12 M1: món do d1-enrich chèn sau khi dựng (deal có mã, added_by) không có trong bản dựng mới → không đem so, tránh chặn ảo (lượt 48726565959: Lazada 148→0, TikTok 24→0).
    // Gói D1 ghi trước khi có added_by: món chèn nhận ra bằng coupon_ids (chỉ appendCouponDeals sinh trường này trên kệ deal).
    if (isVisibleDeal(item) && item.added_by !== 'd1-enrich' && !Array.isArray(item.coupon_ids)) { const p = extractPlatform(item); acc[p] = (acc[p] || 0) + 1; }
    return acc;
  }, {});
  if (Array.isArray(snap)) return countList(snap);
  const boxes = [snap, snap.data, snap.snapshot, snap.home].filter((b) => b && typeof b === 'object' && !Array.isArray(b));
  for (const box of boxes) for (const k of DEAL_ARRAY_KEYS) if (Array.isArray(box[k])) return countList(box[k]);
  for (const box of boxes) {
    if (!Array.isArray(box.shelves)) continue;
    const dealsShelf = box.shelves.find((sh) => sh && sh.id === 'deals' && Array.isArray(sh.items));
    if (dealsShelf) return countList(dealsShelf.items);
  }
  for (const box of boxes) {
    for (const k of PLATFORM_MAP_KEYS) {
      const map = box[k];
      if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
      const counts = {};
      for (const [rawKey, val] of Object.entries(map)) {
        const plat = normalizePlatform(rawKey) || rawKey.toLowerCase();
        if (Array.isArray(val)) counts[plat] = (counts[plat] || 0) + val.filter(isVisibleDeal).length;
        else if (typeof val === 'number' && Number.isFinite(val) && val >= 0) counts[plat] = (counts[plat] || 0) + val;
        else if (val && typeof val === 'object' && Array.isArray(val.deals)) counts[plat] = (counts[plat] || 0) + val.deals.filter(isVisibleDeal).length;
        else if (val && typeof val === 'object' && typeof (val.visible ?? val.count) === 'number' && Number.isFinite(val.visible ?? val.count) && (val.visible ?? val.count) >= 0) counts[plat] = (counts[plat] || 0) + (val.visible ?? val.count);
        else throw new Error(`Gia tri khong hop le cho san "${rawKey}"`);
      }
      return counts;
    }
  }
  throw new Error('Khong tim thay danh sach deal hoac bang dem theo san trong snapshot');
}

// Trả về MẢNG deal (tham chiếu) mà countVisibleDealsByPlatform đếm; null nếu gói chỉ có bảng đếm.
export function dealListRef(input) {
  if (!input || typeof input !== 'object') return null;
  if (Array.isArray(input)) return input;
  if ('payload' in input && Object.keys(input).length === 1) return dealListRef(input.payload);
  const boxes = [input, input.data, input.snapshot, input.home].filter((b) => b && typeof b === 'object' && !Array.isArray(b));
  for (const box of boxes) for (const k of DEAL_ARRAY_KEYS) if (Array.isArray(box[k])) return box[k];
  for (const box of boxes) {
    const sh = Array.isArray(box.shelves) ? box.shelves.find((s) => s && s.id === 'deals' && Array.isArray(s.items)) : null;
    if (sh) return sh.items;
  }
  return null;
}

// 12/12 M1 (TĐH P0, luật 22 "một sàn hỏng không chặn cả gói"): sàn bị cổng chặn thì mang kệ của chính sàn đó từ gói D1 đang chạy
// sang ứng viên (giữ bản tốt, đánh dấu carried_from), kèm route /go của món; các sàn khác ghi bản mới. Cổng giữ nguyên ngưỡng.
export function carryBlockedPlatforms(candidate, current, blocked) {
  const cand = dealListRef(candidate), cur = dealListRef(current);
  if (!cand || !cur || !blocked?.length) return {carried: {}, routes: 0};
  const want = new Set(blocked), have = new Set(cand.map((d) => String(d?.id ?? '')));
  const from = current?.snapshot?.generatedAt ?? current?.generatedAt ?? null;
  const carried = {}, goPaths = new Set();
  for (const d of cur) {
    if (!isVisibleDeal(d) || d.added_by === 'd1-enrich' || Array.isArray(d.coupon_ids)) continue;
    const p = extractPlatform(d);
    if (!want.has(p) || have.has(String(d.id ?? ''))) continue;
    cand.push({...d, carried_from: from, carried_reason: 'NEVER_WORSE_CARRY'});
    have.add(String(d.id ?? '')); carried[p] = (carried[p] || 0) + 1;
    if (d.goPath) goPaths.add(d.goPath);
  }
  let routes = 0;
  if (Array.isArray(candidate?.routes) && Array.isArray(current?.routes)) {
    const known = new Set(candidate.routes.map((r) => r?.goPath));
    for (const r of current.routes) if (goPaths.has(r?.goPath) && !known.has(r.goPath)) { candidate.routes.push(r); known.add(r.goPath); routes++; }
  }
  return {carried, routes, from};
}

// 12/12 M2 (TĐH U2, luật 22): cổng ghi D1 (lib/snapshot-write-gate.mjs) đòi MỌI sàn trên kệ deals không ít hơn gói đang chạy, đếm cả món
// d1-enrich; cổng 50% ở trên thì bỏ món d1-enrich. Lượt 48946331964 qua cổng 50% nhưng bị cổng ghi giữ: Lazada 0<142, TikTok 0<24 (enrich trước ghi
// không gắn lại vì gói nguồn coupons 0), Tiki 76<83, CellphoneS 114<117. Bù đúng phần hụt của từng sàn bằng món của chính gói đang chạy
// (cách đếm như cổng ghi, đánh dấu carried_from), bỏ món có mã đã hết hạn; không tạo món mới, không đổi ngưỡng cổng nào.
const shelfPlatform = (d) => d?.platform || '?';
export function topUpShortPlatforms(candidate, current, {now = Date.now()} = {}) {
  const cand = dealListRef(candidate), cur = dealListRef(current);
  if (!cand || !cur) return {carried: {}, routes: 0};
  const count = (arr) => arr.reduce((a, d) => { const p = shelfPlatform(d); a[p] = (a[p] || 0) + 1; return a; }, {});
  const want = count(cur), have = count(cand), ids = new Set(cand.map((d) => String(d?.id ?? '')));
  const from = current?.snapshot?.generatedAt ?? current?.generatedAt ?? null;
  const carried = {}, goPaths = new Set();
  for (const d of cur) {
    const p = shelfPlatform(d), id = String(d?.id ?? '');
    if (!id || (have[p] || 0) >= want[p] || ids.has(id)) continue;
    const exp = Date.parse(d?.best_coupon?.expires_at || d?.best_coupon?.expiresAt || '');
    if (d?.best_coupon && Number.isFinite(exp) && exp <= now) continue;
    cand.push({...d, carried_from: from, carried_reason: 'WRITE_GATE_TOPUP'});
    ids.add(id); have[p] = (have[p] || 0) + 1; carried[p] = (carried[p] || 0) + 1;
    if (d.goPath) goPaths.add(d.goPath);
  }
  let routes = 0;
  if (Array.isArray(candidate?.routes) && Array.isArray(current?.routes)) {
    const known = new Set(candidate.routes.map((r) => r?.goPath));
    for (const r of current.routes) if (goPaths.has(r?.goPath) && !known.has(r.goPath)) { candidate.routes.push(r); known.add(r.goPath); routes++; }
  }
  const short = Object.fromEntries(Object.entries(want).filter(([p, n]) => (have[p] || 0) < n).map(([p, n]) => [p, n - (have[p] || 0)]));
  return {carried, routes, from, short};
}

export function comparePlatformCounts(currentCounts, candidateCounts, maxDropRatio = DEFAULT_MAX_DROP_RATIO) {
  if (!currentCounts || typeof currentCounts !== 'object' || Array.isArray(currentCounts)) throw new Error('Bang dem D1 hien tai khong hop le');
  if (!candidateCounts || typeof candidateCounts !== 'object' || Array.isArray(candidateCounts)) throw new Error('Bang dem ban ung vien khong hop le');
  if (typeof maxDropRatio !== 'number' || !Number.isFinite(maxDropRatio) || maxDropRatio < 0 || maxDropRatio > 1) throw new Error('Nguong roi maxDropRatio khong hop le');
  const keys = Array.from(new Set([...Object.keys(currentCounts), ...Object.keys(candidateCounts)])).sort();
  const rows = keys.map((platform) => {
    const before = currentCounts[platform] === undefined ? 0 : Number(currentCounts[platform]);
    const after = candidateCounts[platform] === undefined ? 0 : Number(candidateCounts[platform]);
    if (!Number.isFinite(before) || before < 0 || !Number.isFinite(after) || after < 0) throw new Error(`So lieu san "${platform}" khong hop le`);
    const dropRatio = before === 0 ? 0 : (before - after) / before;
    const blocked = before > 0 && dropRatio > maxDropRatio;
    const status = before === 0 ? (after > 0 ? 'new' : 'unchanged') : (blocked ? 'blocked' : (dropRatio > 0 ? 'dropped_ok' : (dropRatio < 0 ? 'grew' : 'unchanged')));
    return { platform, before, after, delta: after - before, drop_ratio: Math.round(dropRatio * 10000) / 10000, drop_pct: Math.round(dropRatio * 1000) / 10, status, blocked };
  });
  const blockedPlatforms = rows.filter((r) => r.blocked).map((r) => r.platform);
  const allowPublish = blockedPlatforms.length === 0;
  return {
    decision: allowPublish ? 'allow' : 'block', allow_publish: allowPublish,
    max_drop_pct: Math.round(maxDropRatio * 1000) / 10, blocked_platforms: blockedPlatforms,
    total_before: rows.reduce((s, r) => s + r.before, 0), total_after: rows.reduce((s, r) => s + r.after, 0), platforms: rows,
  };
}

export function parseWranglerD1Payload(rawStdout) {
  if (typeof rawStdout !== 'string' || !rawStdout.trim()) throw new Error('wrangler d1 execute tra ve rong');
  const trimmed = rawStdout.trim();
  let parsed;
  try { parsed = JSON.parse(trimmed); } catch {
    const idx = trimmed.search(/^\s*[\[{]/m);
    if (idx < 0) throw new Error('wrangler d1 execute tra ve JSON khong hop le');
    try { parsed = JSON.parse(trimmed.slice(idx)); } catch { throw new Error('wrangler d1 execute tra ve JSON khong hop le'); }
  }
  const entry = Array.isArray(parsed) ? parsed[0] : (Array.isArray(parsed?.result) ? parsed.result[0] : parsed);
  if (!entry || typeof entry !== 'object') throw new Error('Phan hoi D1 thieu ket qua');
  if (entry.success === false) throw new Error('Truy van D1 that bai (success=false)');
  if (!Array.isArray(entry.results) || entry.results.length === 0) throw new Error('Khong tim thay ban ghi id=1 trong site_snapshot_current');
  const payload = entry.results[0]?.payload;
  if (payload === undefined || payload === null) throw new Error('Ban ghi D1 thieu cot payload');
  if (typeof payload === 'string') { try { return JSON.parse(payload); } catch { throw new Error('Cot payload trong D1 khong phai JSON hop le'); } }
  if (typeof payload === 'object') return payload;
  throw new Error('Cot payload trong D1 co kieu khong hop le');
}

function resolveDbAndConfig(cwd, db) {
  if (!UUID_RE.test(db)) return { targetDb: db, tmpCfg: null };
  for (const name of ['wrangler.toml', 'wrangler.jsonc', 'wrangler.json']) {
    const fp = path.join(cwd, name);
    if (!fs.existsSync(fp)) continue;
    const text = fs.readFileSync(fp, 'utf8');
    const pos = text.indexOf(db);
    const m = pos >= 0 ? text.slice(Math.max(0, pos - 300), pos + 300).match(/database_name\s*[:=]\s*["']([^"']+)["']/) : null;
    if (m) return { targetDb: m[1], tmpCfg: null };
  }
  const tmpCfg = path.join(os.tmpdir(), `jayt-gate-wrangler-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(tmpCfg, JSON.stringify({ name: 'jayt-vong-cloud-gate', compatibility_date: '2026-01-01', d1_databases: [{ binding: 'DB', database_name: 'DB', database_id: db }] }), 'utf8');
  return { targetDb: 'DB', tmpCfg };
}

export function readD1Snapshot(opts = {}) {
  const cwd = opts.cwd || process.cwd();
  const sql = opts.sql || DEFAULT_SQL;
  const db = opts.db || process.env.CLOUDFLARE_D1_DATABASE || process.env.CLOUDFLARE_DATABASE_ID || '';
  if (!db) throw new Error('Thieu ten hoac ID D1 (CLOUDFLARE_D1_DATABASE / CLOUDFLARE_DATABASE_ID)');
  const { targetDb, tmpCfg } = resolveDbAndConfig(cwd, db);
  const wArgs = ['d1', 'execute', targetDb, '--remote', '--json', '--command', sql, ...(tmpCfg ? ['--config', tmpCfg] : [])];
  const scriptOverride = opts.wranglerScript || process.env.JAYT_WRANGLER_SCRIPT;
  const binOverride = opts.wranglerBin || process.env.JAYT_WRANGLER_BIN;
  const localBin = path.join(cwd, 'node_modules', '.bin', process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler');
  const [cmd, args] = scriptOverride
    ? [process.execPath, [scriptOverride, ...wArgs]]
    : (binOverride ? [binOverride, wArgs] : (fs.existsSync(localBin) ? [localBin, wArgs] : [process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', 'wrangler', ...wArgs]]));
  try {
    const res = (opts.spawnFn || spawnSync)(cmd, args, {
      cwd, encoding: 'utf8', timeout: opts.timeoutMs || 60000, maxBuffer: 50 * 1024 * 1024,
      shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd),
      env: { ...process.env, NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' },
    });
    if (res.error) throw new Error(`Khong chay duoc wrangler: ${res.error.message}`);
    if (res.status !== 0) {
      const detail = String(res.stderr || res.stdout || '').trim().slice(0, 300);
      throw new Error(`wrangler thoat ma ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    return parseWranglerD1Payload(res.stdout);
  } finally {
    if (tmpCfg) { try { fs.unlinkSync(tmpCfg); } catch {} }
  }
}

export function formatSummaryMarkdown(report) {
  const head = report.allow_publish
    ? `Kết luận: Cho phép ghi D1 (không có sàn nào giảm quá ${report.max_drop_pct}%).`
    : `Cảnh báo: Chặn ghi D1 do sàn giảm quá ${report.max_drop_pct}% (${report.blocked_platforms.join(', ')}). Giữ nguyên bản D1 hiện tại.`;
  const lines = ['### Cổng kiểm soát dữ liệu D1', '', head, '', '| Sàn | D1 hiện tại | Bản mới | Thay đổi | Mức giảm | Trạng thái |', '| --- | ---: | ---: | ---: | ---: | --- |'];
  for (const r of report.platforms) {
    lines.push(`| ${r.platform} | ${r.before} | ${r.after} | ${r.delta > 0 ? `+${r.delta}` : r.delta} | ${r.before === 0 ? 'mới' : `${r.drop_pct}%`} | ${r.status} |`);
  }
  lines.push(`| **Tổng** | **${report.total_before}** | **${report.total_after}** | **${report.total_after - report.total_before}** | | **${report.decision}** |`, '');
  return lines.join('\n');
}

function extractJsonTsMs(raw) {
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    for (const box of [obj, obj.meta, obj.header].filter((b) => b && typeof b === 'object')) {
      for (const k of TS_KEYS) {
        const v = box[k];
        if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? v : (v > 1e9 ? v * 1000 : null);
        if (typeof v === 'string' && v.trim()) { const ms = Date.parse(v); if (Number.isFinite(ms)) return ms; }
      }
    }
  } catch { return null; }
  return null;
}

function hasInboxData(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.length > 0;
    if (!parsed || typeof parsed !== 'object') return false;
    for (const k of [...DEAL_ARRAY_KEYS, 'rows', 'records', 'books', 'vouchers', 'products']) if (Array.isArray(parsed[k])) return parsed[k].length > 0;
    return Object.keys(parsed).length > 0;
  } catch { return raw.trim().length > 0; }
}

export function checkInbox(opts = {}) {
  const repoRoot = path.resolve(opts.repoRoot || process.cwd());
  const maxAgeHours = Number.isFinite(opts.maxAgeHours) ? opts.maxAgeHours : DEFAULT_INBOX_MAX_AGE_HOURS;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const syncFromGit = Boolean(opts.syncFromGit);
  const trackedSet = new Set();
  const candidates = new Set();
  const matches = (rel) => { const n = rel.replace(/\\/g, '/').toLowerCase(); return /\.(json|jsonl)$/.test(n) && (n.includes('/inbox/') || IP_BLOCKED_SOURCES.some((s) => n.includes(s))); };
  if (syncFromGit) {
    const ls = spawnSync('git', ['ls-files', 'state'], { cwd: repoRoot, encoding: 'utf8' });
    if (ls.status === 0 && ls.stdout) for (const rel of ls.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) if (matches(rel)) { trackedSet.add(rel); candidates.add(rel); }
  }
  for (const sub of ['state/inbox', 'state/out']) {
    const dir = path.join(repoRoot, sub);
    if (!fs.existsSync(dir)) continue;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) if (ent.isFile() && matches(`${sub}/${ent.name}`)) candidates.add(`${sub}/${ent.name}`);
  }
  const files = Array.from(candidates).sort().map((rel) => {
    const abs = path.join(repoRoot, rel);
    let syncedFromRepo = false;
    let diskRaw = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    let diskTs = diskRaw !== null ? (extractJsonTsMs(diskRaw) ?? fs.statSync(abs).mtimeMs) : null;
    if (syncFromGit && trackedSet.has(rel)) {
      const show = spawnSync('git', ['show', `HEAD:${rel}`], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
      if (show.status === 0 && hasInboxData(show.stdout)) {
        const log = spawnSync('git', ['log', '-1', '--format=%ct', '--', rel], { cwd: repoRoot, encoding: 'utf8' });
        const repoTs = extractJsonTsMs(show.stdout) ?? (log.status === 0 && /^\d+$/.test(log.stdout.trim()) ? Number(log.stdout.trim()) * 1000 : null);
        if (diskRaw === null || !hasInboxData(diskRaw) || (repoTs !== null && (diskTs === null || repoTs >= diskTs))) {
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, show.stdout, 'utf8');
          diskRaw = show.stdout; diskTs = repoTs ?? nowMs; syncedFromRepo = true;
        }
      }
    }
    const nonEmpty = hasInboxData(diskRaw);
    const ageHours = diskTs !== null ? Math.round(((nowMs - diskTs) / 3600000) * 100) / 100 : null;
    const status = !nonEmpty ? 'empty' : (ageHours === null || ageHours > maxAgeHours || ageHours < -1 ? 'stale' : 'fresh');
    return { file: rel, status, action: status === 'fresh' ? 'use_inbox' : 'keep_d1', age_hours: ageHours, synced_from_repo: syncedFromRepo };
  });
  return {
    checked_at: new Date(nowMs).toISOString(), max_age_hours: maxAgeHours, total_files: files.length,
    fresh_count: files.filter((f) => f.status === 'fresh').length, keep_d1_files: files.filter((f) => f.action === 'keep_d1').map((f) => f.file), files,
  };
}

export function shouldSkipHomeD1Write(flagData, nowMs = Date.now(), defaultWindowMinutes = DEFAULT_SKIP_WINDOW_MINUTES) {
  if (!flagData || typeof flagData !== 'object' || flagData.d1_written !== true) return { skip: false, reason: 'no_cloud_write' };
  const ts = Number.isFinite(flagData.written_epoch_ms) ? flagData.written_epoch_ms : Date.parse(flagData.written_at || '');
  if (!Number.isFinite(ts)) return { skip: false, reason: 'invalid_timestamp' };
  const win = Number.isFinite(flagData.skip_window_minutes) && flagData.skip_window_minutes > 0 ? flagData.skip_window_minutes : defaultWindowMinutes;
  const ageMin = (nowMs - ts) / 60000;
  const skip = ageMin >= 0 && ageMin <= win;
  return { skip, reason: skip ? 'recent_cloud_write' : (ageMin < 0 ? 'future_timestamp' : 'expired'), age_minutes: Math.round(ageMin * 10) / 10, window_minutes: win };
}

export function writeCloudFlag({ outPath, gateReportPath, skipMinutes = DEFAULT_SKIP_WINDOW_MINUTES, nowMs = Date.now() }) {
  const platforms = {};
  if (gateReportPath && fs.existsSync(gateReportPath)) {
    try { for (const r of JSON.parse(fs.readFileSync(gateReportPath, 'utf8')).platforms || []) platforms[r.platform] = r.after; } catch {}
  }
  const flag = {
    written_at: new Date(nowMs).toISOString(), written_epoch_ms: nowMs, skip_window_minutes: skipMinutes, d1_written: true,
    source: 'github-actions', workflow: process.env.GITHUB_WORKFLOW || 'JayT vong du lieu cloud',
    run_id: process.env.GITHUB_RUN_ID || '', run_attempt: process.env.GITHUB_RUN_ATTEMPT || '', sha: process.env.GITHUB_SHA || '', platforms,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(flag, null, 2)}\n`, 'utf8');
  return flag;
}

const writeGh = (k, txt) => { if (process.env[k]) fs.appendFileSync(process.env[k], txt, 'utf8'); };
const writeJson = (fp, d) => { if (fp) { fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, `${JSON.stringify(d, null, 2)}\n`, 'utf8'); } };
const parseArgs = (argv) => {
  const o = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    const eq = argv[i].indexOf('=');
    if (eq > 0) o[argv[i].slice(2, eq)] = argv[i].slice(eq + 1);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) o[argv[i].slice(2)] = argv[++i];
    else o[argv[i].slice(2)] = true;
  }
  return o;
};

export function main(argv = process.argv.slice(2)) {
  const hasCmd = argv[0] && !argv[0].startsWith('--');
  const cmd = hasCmd ? argv[0] : 'compare';
  const opts = parseArgs(hasCmd ? argv.slice(1) : argv);
  if (cmd === 'check-inbox') {
    const rep = checkInbox({ repoRoot: opts['repo-root'] || process.cwd(), maxAgeHours: opts['max-age-hours'] !== undefined ? Number(opts['max-age-hours']) : DEFAULT_INBOX_MAX_AGE_HOURS, syncFromGit: Boolean(opts['sync-from-git']) });
    writeJson(opts.report, rep);
    const md = [`### Kiểm tra tuổi hộp thư máy nhà (<= ${rep.max_age_hours} giờ)`, '', `Tổng tệp: ${rep.total_files} | Hợp lệ: ${rep.fresh_count} | Giữ D1 cũ: ${rep.keep_d1_files.length}`, '', ...rep.files.map((f) => `- \`${f.file}\`: ${f.status} (${f.age_hours ?? 'không rõ'} giờ) -> ${f.action}`), ''].join('\n');
    writeGh('GITHUB_STEP_SUMMARY', `${md}\n`);
    process.stdout.write(`${JSON.stringify(rep, null, 2)}\n`);
    return 0;
  }
  if (cmd === 'write-flag') {
    const flag = writeCloudFlag({ outPath: opts.out || 'state/cloud/vong-cloud-last.json', gateReportPath: opts['gate-report'], skipMinutes: opts['skip-minutes'] !== undefined ? Number(opts['skip-minutes']) : DEFAULT_SKIP_WINDOW_MINUTES });
    process.stdout.write(`${JSON.stringify(flag, null, 2)}\n`);
    return 0;
  }
  if (cmd !== 'compare') { process.stderr.write(`Lenh khong ho tro: ${cmd}\n`); return 1; }
  try {
    const candidatePath = opts.candidate || 'state/cloud/site-snapshot.json';
    if (!fs.existsSync(candidatePath)) throw new Error(`Khong tim thay tep ban ung vien: ${candidatePath}`);
    const candidateSnap = JSON.parse(fs.readFileSync(candidatePath, 'utf8'));
    const currentSnap = opts.current ? JSON.parse(fs.readFileSync(opts.current, 'utf8')) : readD1Snapshot({ db: opts.db, sql: opts.sql });
    const maxDropPct = opts['max-drop-pct'] !== undefined ? Number(opts['max-drop-pct']) : 50;
    if (!Number.isFinite(maxDropPct) || maxDropPct < 0 || maxDropPct > 100) throw new Error(`Gia tri --max-drop-pct khong hop le: ${opts['max-drop-pct']}`);
    let report = comparePlatformCounts(countVisibleDealsByPlatform(currentSnap), countVisibleDealsByPlatform(candidateSnap), maxDropPct / 100);
    if (opts['carry-blocked'] && !report.allow_publish) {
      const firstBlocked = report.blocked_platforms;
      const carry = carryBlockedPlatforms(candidateSnap, currentSnap, firstBlocked);
      const again = comparePlatformCounts(countVisibleDealsByPlatform(currentSnap), countVisibleDealsByPlatform(candidateSnap), maxDropPct / 100);
      const text = JSON.stringify(candidateSnap), maxBytes = Number(opts['carry-max-bytes'] || 3.6 * 1024 * 1024);
      if (again.allow_publish && Buffer.byteLength(text) <= maxBytes) {
        fs.writeFileSync(candidatePath + '.tmp', text); fs.renameSync(candidatePath + '.tmp', candidatePath);
        report = {...again, carried_platforms: firstBlocked, carry};
        process.stderr.write(`NEVER_WORSE_CARRY ${JSON.stringify({blocked: firstBlocked, ...carry, bytes: Buffer.byteLength(text)})}\n`);
      } else {
        report = {...report, carry_failed: again.allow_publish ? 'OVER_MAX_BYTES' : 'STILL_BLOCKED', carry};
      }
    }
    if (opts['carry-blocked'] && report.allow_publish) {
      const topup = topUpShortPlatforms(candidateSnap, currentSnap);
      if (Object.keys(topup.carried).length) {
        const text = JSON.stringify(candidateSnap), maxBytes = Number(opts['carry-max-bytes'] || 3.6 * 1024 * 1024), bytes = Buffer.byteLength(text);
        if (bytes <= maxBytes) { fs.writeFileSync(candidatePath + '.tmp', text); fs.renameSync(candidatePath + '.tmp', candidatePath); report = {...report, topup}; }
        else report = {...report, topup_failed: 'OVER_MAX_BYTES', topup};
        process.stderr.write(`NEVER_WORSE_TOPUP ${JSON.stringify({...topup, bytes, written: bytes <= maxBytes})}\n`);
      }
    }
    writeJson(opts.report, report);
    writeGh('GITHUB_OUTPUT', `allow_publish=${report.allow_publish}\ndecision=${report.decision}\nblocked_platforms=${report.blocked_platforms.join(',')}\n`);
    writeGh('GITHUB_STEP_SUMMARY', `${formatSummaryMarkdown(report)}\n`);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    writeGh('GITHUB_OUTPUT', 'allow_publish=false\ndecision=error\nblocked_platforms=\n');
    writeGh('GITHUB_STEP_SUMMARY', `### Cổng kiểm soát dữ liệu D1\n\nLỗi bộ đo: ${msg}. Dừng ghi D1 để bảo toàn dữ liệu.\n\n`);
    process.stderr.write(`[vong-cloud-gate] error: ${msg}\n`);
    return 1;
  }
}

const entryHref = process.argv[1] ? pathToFileURL((() => { try { return fs.realpathSync(process.argv[1]); } catch { return path.resolve(process.argv[1]); } })()).href : '';
if (entryHref && entryHref === import.meta.url) process.exit(main());
