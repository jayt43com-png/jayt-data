// 11/12 M4: thử nguồn chính thức AccessTrade cho LIVE của Lazada/TikTok Shop (chỉ đọc, không in token).
// Lượt 1-2 (run 48700608196, 48700739195): datafeeds Shopee không lọc theo gian (shop_id 429), 34 gian, không có gian live.
// Lượt 3: offers_informations (ưu đãi có giờ bắt đầu/kết thúc) — lật hết trang, đếm ưu đãi nhắc tới livestream theo sàn.
const TOKEN = process.env.AT_API_TOKEN || "";
const H = { Authorization: "Token " + TOKEN, accept: "application/json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE_RE = /livestream|live stream|lazlive|\blive\b|phiên live|xem live/i;

async function get(q, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch("https://api.accesstrade.vn" + q, { headers: H });
    if (r.status === 429) { await sleep(3000 * (i + 1)); continue; }
    let j = null; try { j = JSON.parse(await r.text()); } catch {}
    return { status: r.status, j };
  }
  return { status: 429, j: null };
}

if (!TOKEN) { console.log("Thieu AT_API_TOKEN"); process.exit(2); }
const camps = (await get("/v1/campaigns?approval=successful&limit=200")).j?.data || [];
const ms = [...new Set(camps.map((c) => String(c.merchant || "")).filter((m) => /laz|tiktok/i.test(m)))];
console.log("campaign merchants", JSON.stringify(camps.filter((c) => /laz|tiktok/i.test(String(c.merchant))).map((c) => [c.merchant, c.id, String(c.name || "").slice(0, 40)])));
for (const merchant of ms) {
  let page = 1, seen = 0, live = [], total = null, pages = 0;
  for (;;) {
    const r = await get(`/v1/offers_informations?merchant=${merchant}&limit=100&page=${page}`);
    const d = r.j?.data || [];
    if (page === 1) { total = r.j?.total ?? r.j?.count ?? null; console.log(merchant, "trang1", r.status, "keys", Object.keys(d[0] || {}).join(",")); }
    pages++; seen += d.length;
    for (const x of d) { const s = `${x.name || ""} ${x.content || ""}`; if (LIVE_RE.test(s)) live.push({ name: String(x.name || "").slice(0, 70), start: x.start_time, end: x.end_time, coupons: (x.coupons || []).length, link: String(x.link || x.aff_link || "").slice(0, 60), img: !!x.image }); }
    if (d.length < 100 || page >= 60) break;
    page++; await sleep(400);
  }
  console.log(merchant, "total", total, "pages", pages, "doc", seen, "live", live.length);
  for (const l of live.slice(0, 8)) console.log("  ", JSON.stringify(l));
}
