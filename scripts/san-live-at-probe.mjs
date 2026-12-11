// 11/12 M4 (TĐH 2a): thử feed đối tác AccessTrade làm nguồn giá cho gian đang live Shopee.
// Chỉ đọc (GET), không in token. Lượt 1 (run 48700608196): tham số shop_id/merchant_id/seller_id -> 429, shopid bị bỏ qua,
// trường shop_id trống nhưng url có shopee.vn/product/<shop>/<item>. Lượt 2: quét HẾT feed (luật 16) theo trang, lọc gian ở phía mình.
const TOKEN = process.env.AT_API_TOKEN || "";
const shops = new Set((process.env.SHOPS || "88201679,1367869475,1754914").split(",").map((s) => s.trim()).filter(Boolean));
const LIMIT = Number(process.env.LIMIT || 200);
const H = { Authorization: "Token " + TOKEN, accept: "application/json" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(q, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch("https://api.accesstrade.vn" + q, { headers: H });
    if (r.status === 429) { await sleep(3000 * (i + 1)); continue; }
    const t = await r.text();
    let j = null; try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  }
  return { status: 429, j: null };
}

if (!TOKEN) { console.log("Thieu AT_API_TOKEN"); process.exit(2); }
const first = await get(`/v1/datafeeds?domain=shopee.vn&limit=${LIMIT}&page=1`);
const total = Number(first.j?.total) || 0, pages = Math.ceil(total / LIMIT);
console.log("total", total, "limit", LIMIT, "pages", pages, "trang1", first.status, "n", first.j?.data?.length ?? 0);
const hit = {}, shopCount = new Map(); let seen = 0, failed = 0, newest = "";
for (let p = 1; p <= pages; p++) {
  const r = p === 1 ? first : await get(`/v1/datafeeds?domain=shopee.vn&limit=${LIMIT}&page=${p}`);
  const d = r.j?.data || [];
  if (r.status !== 200) failed++;
  for (const x of d) {
    seen++;
    const m = String(x.url || "").match(/shopee\.vn\/product\/(\d+)\/(\d+)/);
    if (!m) continue;
    shopCount.set(m[1], (shopCount.get(m[1]) || 0) + 1);
    if (x.update_time && x.update_time > newest) newest = x.update_time;
    if (shops.has(m[1])) (hit[m[1]] ||= []).push({ item: m[2], name: String(x.name || "").slice(0, 60), price: x.price, discount: x.discount, update: x.update_time });
  }
  await sleep(400);
}
console.log("da_doc", seen, "/", total, "trang_loi", failed, "so_gian", shopCount.size, "moi_nhat", newest);
for (const s of shops) console.log("gian", s, "so_mon", (hit[s] || []).length, JSON.stringify((hit[s] || []).slice(0, 3)));
console.log("top_gian", JSON.stringify([...shopCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)));
