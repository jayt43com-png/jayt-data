// 10/12 M3-A: deep link JayT luon neu chien dich (luat 07/12: "dang khong co chien dich thi hong").
// Kiem tinh 10/12 09:2x: 1.197/4.105 link khach bam thieu campaign (gom-deal, vong deal song, routes snapshot, resolver).
// withCampaign: go.isclix.com/deep_link/<pub>?url=<dich> -> go.isclix.com/deep_link/<pub>/<campaign cua san>?url=<dich>.
// Giu nguyen dich (Worker so url === destination_url). Link khac / san chua co chien dich: tra nguyen.
// Khong import node:* (src/gom-deal.js tren Cloudflare Worker dung chung tep nay).
import {suaDau} from './sua-dau.mjs';
export const PUB = '7056405346456083290';
// Chien dich JayT theo ten mien dich (deal-feed-job CAMPAIGN_IDS + TikTok Shop).
export const CAMPAIGNS = {
  'shopee.vn': '4751584435713464237', 'lazada.vn': '5087153089503673507', 'tiki.vn': '4348614231480407268',
  'cellphones.com.vn': '6259155740535091857', 'tiktok.com': '6648523843406889655',
  'concung.com': '5204532880919025215', 'klook.com': '4704521809526929067'
};
export function rootDomain(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  for (const d of Object.keys(CAMPAIGNS)) if (h === d || h.endsWith('.' + d)) return d;
  return h;
}

export function withCampaign(link) {
  if (typeof link !== 'string' || !link.startsWith('https://go.isclix.com/deep_link/')) return link;
  let u; try { u = new URL(link); } catch { return link; }
  if (u.pathname !== '/deep_link/' + PUB) return link;
  const keys = [...u.searchParams.keys()];
  if (keys.length !== 1 || keys[0] !== 'url') return link;
  const target = u.searchParams.get('url');
  let t; try { t = new URL(target); } catch { return link; }
  const camp = CAMPAIGNS[rootDomain(t.host)];
  return camp ? `https://go.isclix.com/deep_link/${PUB}/${camp}?url=${encodeURIComponent(target)}` : link;
}

// Chuan hoa payload deal song (live_deals_multi). Tra so link da doi.
export function normalizeDealPayload(p) {
  let n = 0;
  if (typeof p?.name === 'string') p.name = suaDau(p.name); // 12/12 M1: ten nguon roi dau thanh, chi sua khi chac chan (lib/sua-dau.mjs)
  if (p?.route?.aff_link) { const v = withCampaign(p.route.aff_link); if (v !== p.route.aff_link) { p.route.aff_link = v; n++; } }
  if (p?.affiliateUrl) { const v = withCampaign(p.affiliateUrl); if (v !== p.affiliateUrl) { p.affiliateUrl = v; n++; } }
  return n;
}

// Chuan hoa than snapshot D1 (routes, resolver.links, resolver.catalog, lich live, gia theo san). Tra so link da doi.
export function normalizeSnapshotBody(body) {
  let n = 0;
  const fix = (o, k) => { if (o && typeof o[k] === 'string') { const v = withCampaign(o[k]); if (v !== o[k]) { o[k] = v; n++; } } };
  for (const r of body?.routes || []) fix(r, 'aff_link');
  for (const l of body?.resolver?.links || []) fix(l, 'aff_link');
  for (const c of body?.resolver?.catalog || []) fix(c, 'affiliate_url');
  for (const s of body?.snapshot?.liveSchedule || []) fix(s, 'aff_link');
  for (const sh of body?.snapshot?.shelves || []) for (const it of sh?.items || []) for (const pb of it?.price_by_platform || []) fix(pb, 'affiliate_url');
  return n;
}
