#!/usr/bin/env node
// 10/12 M3-A (Chu tich: "kiem lai toan bo link affiliate va o dan link boc affiliate la quan trong nhat cua JayT, song con, khong de tut").
// Kiem TINH 100% link khach bam duoc, KHONG goi tracker (go.isclix.com / click.accesstrade.vn khong bao gio bi fetch o day).
// Nguon: D1 live_deals_multi (deal dang hien), site_snapshot_current (routes /go, resolver, lich live, gia theo san), HTML trang chinh.
// Moi link phai la deep link JayT: go.isclix.com/deep_link/<pub>/<campaign>?url=<dich> voi campaign dung cua san, dich dung ten mien.
import {snapshotTooLarge} from '../lib/snapshot-size-budget.mjs';
import {snapshotWriteGate} from '../lib/snapshot-write-gate.mjs';
import {writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

import {PUB, CAMPAIGNS, rootDomain, normalizeDealPayload, normalizeSnapshotBody} from '../lib/aff-campaign.mjs';
export {PUB, CAMPAIGNS, rootDomain};
const MERCHANT_RE = /(^|\.)(shopee\.vn|shope\.ee|lazada\.vn|tiki\.vn|ti\.ki|tiktok\.com|cellphones\.com\.vn|concung\.com|klook\.com|foody\.vn|shopeefood\.vn|grab\.com|be\.com\.vn|pasgo\.vn|agoda\.com|traveloka\.com)$/;
// Ket luan cho 1 link khach bam. dest: URL dich ky vong (neu co).
export function classifyLink(link, dest = null) {
  let u;
  try { u = new URL(link); } catch { return {kind: 'hong', note: 'url-loi'}; }
  if (u.host === 'go.isclix.com') {
    const m = /^\/deep_link\/(?:v\d+\/)?(\d+)(?:\/(\d+))?$/.exec(u.pathname);
    if (!m) return {kind: 'hong', note: 'path-la'};
    if (m[1] !== PUB) return {kind: 'sai-pub'};
    const target = u.searchParams.get('url') || u.searchParams.get('url_enc');
    let t; try { t = new URL(target); } catch { return {kind: 'hong', note: 'thieu-dich'}; }
    const d = rootDomain(t.host);
    if (dest && target !== dest) return {kind: 'dich-lech', domain: d};
    if (!m[2]) return {kind: 'thieu-campaign', domain: d};
    if (CAMPAIGNS[d] && CAMPAIGNS[d] !== m[2]) return {kind: 'sai-campaign', domain: d, campaign: m[2]};
    return {kind: 'ok', domain: d, campaign: m[2], known: Boolean(CAMPAIGNS[d])};
  }
  if (MERCHANT_RE.test(u.host.toLowerCase())) return {kind: 'tho', domain: rootDomain(u.host)};
  return {kind: 'khac', domain: u.host};
}

export function tally(entries) {
  const by = {};
  for (const e of entries) {
    const k = e.source + ' | ' + (e.res.domain || '?');
    const b = by[k] ??= {source: e.source, domain: e.res.domain || '?', total: 0, ok: 0, loi: {}, mau: []};
    b.total++;
    if (e.res.kind === 'ok') b.ok++; else { b.loi[e.res.kind] = (b.loi[e.res.kind] || 0) + 1; if (b.mau.length < 3) b.mau.push({id: e.id, link: String(e.link).slice(0, 180)}); }
  }
  const rows = Object.values(by).sort((a, b) => (b.total - b.ok) - (a.total - a.ok));
  const total = rows.reduce((n, r) => n + r.total, 0), ok = rows.reduce((n, r) => n + r.ok, 0);
  return {total, ok, pct: total ? Math.round(ok / total * 10000) / 100 : 100, rows};
}

// Thu link tu cac nguon D1. Thuan: nhan du lieu da doc.
export function collectFromD1({liveRows = [], snapshot = null}) {
  const out = [];
  for (const r of liveRows) {
    let p; try { p = JSON.parse(r.payload); } catch { continue; }
    const src = 'deal-song:' + (p.nguon || 'vong') ;
    const link = p.route?.aff_link || p.affiliateUrl;
    if (!link) { out.push({source: src, id: r.id, link: null, res: {kind: 'khong-link', domain: rootDomain(safeHost(p.sourceUrl))}}); continue; }
    out.push({source: src, id: r.id, link, res: classifyLink(link, p.route?.destination_url || null)});
  }
  if (snapshot) {
    for (const rt of snapshot.routes || []) if (rt && 'aff_link' in rt) {
      if (rt.aff_link === null && rt.direct === true) continue; // quan chinh hang khong co chien dich: di thang co chu dich (venue_official_direct)
      out.push({source: 'snapshot-routes', id: rt.goPath, link: rt.aff_link, res: rt.aff_link ? classifyLink(rt.aff_link, rt.destination_url) : {kind: 'khong-link'}});
    }
    for (const l of snapshot.resolver?.links || []) if (l?.aff_link) out.push({source: 'resolver-links', id: l.goPath || l.id, link: l.aff_link, res: classifyLink(l.aff_link, l.destination_url || null)});
    for (const c of snapshot.resolver?.catalog || []) if (c?.affiliate_url) out.push({source: 'resolver-catalog', id: c.id, link: c.affiliate_url, res: classifyLink(c.affiliate_url)});
    for (const s of snapshot.snapshot?.liveSchedule || []) if (s?.aff_link) out.push({source: 'lich-live', id: s.id || s.shop_url, link: s.aff_link, res: classifyLink(s.aff_link)});
    for (const sh of snapshot.snapshot?.shelves || []) for (const it of sh.items || []) for (const pb of it.price_by_platform || []) if (pb?.affiliate_url) out.push({source: 'gia-theo-san', id: it.id, link: pb.affiliate_url, res: classifyLink(pb.affiliate_url)});
  }
  return out;
}
function safeHost(u) { try { return new URL(u).host; } catch { return ''; } }

// HTML: moi <a href> ra ngoai toi ten mien san/doi tac la link tho (khach bam vao khong qua /go).
export function collectFromHtml(page, html) {
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)) {
    const href = m[1].replace(/&amp;/g, '&');
    if (!/^https?:\/\//i.test(href)) continue;
    const res = classifyLink(href);
    if (res.kind === 'khac') continue;
    out.push({source: 'html:' + page, id: page, link: href, res});
  }
  return out;
}

// Tu sua (M3-A muc 5): deal song thieu chien dich => them chien dich ngay tren D1 (json_set, giu goPath; Worker khong bam goPath theo link).
export async function fixLiveDeals(query, liveRows, nowIso) {
  let fixed = 0;
  for (const r of liveRows) {
    let p; try { p = JSON.parse(r.payload); } catch { continue; }
    if (!normalizeDealPayload(p)) continue;
    const sets = [];
    if (p.route?.aff_link) sets.push(['$.route.aff_link', p.route.aff_link]);
    if (p.affiliateUrl) sets.push(['$.affiliateUrl', p.affiliateUrl]);
    await query(`UPDATE live_deals_multi SET payload = json_set(payload, ${sets.map(() => '?, ?').join(', ')}) WHERE id = ?`, [...sets.flat(), r.id]);
    fixed++;
  }
  if (fixed) await query('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)', [nowIso]);
  return fixed;
}

// 12/12 M3: từ go-live-3 robot không còn được cộng, nên ngày vắng khách click_daily có thể trống dù bộ đếm vẫn sống.
// Khi khóa khach:<ngày> đã có (bản mới đang chạy): bấm thử một lần với tên jayt-qa, KHÔNG đi theo 302 nên không chạm link tiếp thị, rồi xem click-qa:<ngày> có tăng.
export async function clickFreshness(query, now = new Date(), bamThu = null) {
  const vn = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
  const r = await query('SELECT MAX(day) AS day FROM click_daily', []);
  const last = (r.results || [])[0]?.day || null;
  const yesterday = vn(now.getTime() - 86400000);
  const cu = {lastDay: last, ok: !!last && last >= yesterday, rule: 'click_daily phai co dong ngay ' + yesterday + ' tro ve sau'};
  const moi = bamThu && (await query("SELECT key FROM jayt_kv WHERE key >= 'khach:2' AND key < 'khach:3' LIMIT 1", [])).results?.length;
  if (!moi) return cu;
  const dem = async () => { const r = (await query('SELECT payload FROM jayt_kv WHERE key = ?', ['click-qa:' + vn(now.getTime())])).results?.[0]; try { return Number(JSON.parse(r.payload)['jayt-qa']) || 0; } catch { return 0; } };
  const truoc = await dem(); await bamThu(); const qa = (await dem()) > truoc;
  let mua = 0; try { mua = Number(JSON.parse((await query('SELECT payload FROM jayt_kv WHERE key = ?', ['khach:' + yesterday])).results[0].payload).mua) || 0; } catch {}
  return {lastDay: last, ok: qa && (cu.ok || mua === 0), rule: qa ? (mua ? mua + ' may bam mua hom qua thi ' + cu.rule : 'bam thu jayt-qa co ghi') : 'bam thu jayt-qa phai tang khoa click-qa'};
}

export async function runAudit({query, fetchHtml = null, pages = [], now = new Date(), fix = false, bamThu = null} = {}) {
  const since = new Date(now.getTime() - 24 * 3600e3).toISOString();
  const liveRows = (await query('SELECT id, payload FROM live_deals_multi WHERE observed_at > ?', [since])).results || [];
  const snapRow = ((await query('SELECT generated_at, payload FROM site_snapshot_current WHERE id = 1', [])).results || [])[0];
  let snapshot = null; try { snapshot = snapRow ? JSON.parse(snapRow.payload) : null; } catch {}
  let fixedSnapshot = 0;
  if (fix && snapshot) {
    fixedSnapshot = normalizeSnapshotBody(snapshot);
    // Chi ghi neu dong chua bi vong khac thay trong luc doc (cung cach dn-keo-d1).
    if (fixedSnapshot && snapshotTooLarge(JSON.stringify(snapshot))) { console.error('SNAPSHOT_PAYLOAD_TOO_LARGE: bo qua ghi lai goi'); fixedSnapshot = 0; } if (fixedSnapshot) { const g = snapshotWriteGate({next: snapshot, current: JSON.parse(snapRow.payload), currentText: snapRow.payload, checkCoupons: true}); if (!g.ok) { console.error('SNAPSHOT_WRITE_HELD ' + g.why.join('; ')); fixedSnapshot = 0; } }
    if (fixedSnapshot) { const w = await query('UPDATE site_snapshot_current SET payload = ? WHERE id = 1 AND generated_at = ?', [JSON.stringify(snapshot), snapRow.generated_at]); if (!Number(w?.meta?.changes)) fixedSnapshot = 0; }
  }
  // /go tra ca dong da an / cu (khach bam lai the cu, link da chia se): kiem va sua ca dong ngoai 24 gio con thieu chien dich.
  const oldRows = (await query('SELECT id, payload FROM live_deals_multi WHERE observed_at <= ? AND payload LIKE ?', [since, '%deep_link/' + PUB + '?url=%'])).results || [];
  const fixedLive = fix ? await fixLiveDeals(query, [...liveRows, ...oldRows], now.toISOString()) : 0;
  const liveAfter = fixedLive ? ((await query('SELECT id, payload FROM live_deals_multi WHERE observed_at > ?', [since])).results || []) : liveRows;
  const entries = collectFromD1({liveRows: liveAfter, snapshot});
  const oldLeft = fix ? ((await query('SELECT id, payload FROM live_deals_multi WHERE observed_at <= ? AND payload LIKE ?', [since, '%deep_link/' + PUB + '?url=%'])).results || []) : oldRows;
  for (const e of collectFromD1({liveRows: oldLeft})) entries.push({...e, source: 'deal-cu-an'});
  const html = {};
  if (fetchHtml) for (const p of pages) {
    try { const t = await fetchHtml(p); html[p] = 'ok'; entries.push(...collectFromHtml(p, t)); } catch (e) { html[p] = 'loi: ' + String(e?.message || e).slice(0, 60); }
  }
  const t = tally(entries);
  // 10/12 M3-A: dem luot bam /go chet tu 10/11 ma khong ai biet. click_daily theo ngay VN: hom nay hoac hom qua phai co dong.
  const goThu = /\/go\/snapshot-[0-9a-f]{24}/.exec(snapRow?.payload || '')?.[0];
  const demBam = await clickFreshness(query, now, bamThu && goThu ? () => bamThu(goThu) : null);
  return {generatedAt: now.toISOString(), ...t, demBam, fixedLive, fixedSnapshot, html, snapshotRows: snapshot?.routes?.length ?? 0, liveRows: liveRows.length};
}

async function main() {
  const out = process.argv.find((a) => a.endsWith('.json')) || 'state/cloud/affiliate-audit.json';
  const {d1Client} = await import('./price-feed-job.mjs');
  const query = d1Client({...process.env, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  const site = process.env.JAYT_SITE || 'https://jayt43.com';
  const fetchHtml = async (p) => { const r = await fetch(site + p, {headers: {'user-agent': 'jayt-affiliate-audit/1 (+M3-A)'}, redirect: 'follow'}); if (!r.ok) throw new Error('http ' + r.status); return r.text(); };
  const bamThu = async (p) => { try { await fetch(site + p, {headers: {'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile jayt-qa'}, redirect: 'manual', signal: AbortSignal.timeout(20000)}); } catch {} await new Promise(x => setTimeout(x, 4000)); };
  const r = await runAudit({query, bamThu, fetchHtml, pages: ['/', '/ma', '/da-nang', '/deal'], fix: process.argv.includes('--fix')});
  await mkdir(dirname(out), {recursive: true});
  await writeFile(out, JSON.stringify(r, null, 2));
  console.log(`dem-bam: click_daily cuoi ${r.demBam.lastDay} -> ${r.demBam.ok ? 'ok' : 'CHET (khong co dong moi trong 24 gio)'}`);
  console.log(`affiliate-audit: ${r.ok}/${r.total} link boc dung chien dich (${r.pct}%) | tu sua deal song ${r.fixedLive}, snapshot ${r.fixedSnapshot} | deal song ${r.liveRows}, routes ${r.snapshotRows} | html ${JSON.stringify(r.html)}`);
  for (const x of r.rows.filter((x) => x.ok < x.total)) console.log(`  CHUA DAT ${x.source} ${x.domain}: ${x.total - x.ok}/${x.total} ${JSON.stringify(x.loi)}`);
  if (process.env.AUDIT_STRICT === '1' && r.ok < r.total) process.exitCode = 3;
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error('AFFILIATE_AUDIT_FAILED', e?.message); process.exit(1); });
