// 11/12 M4 (TĐH 2a): thử feed đối tác AccessTrade làm nguồn giá cho gian đang live Shopee.
// Chỉ đọc (GET), không in token. Câu hỏi: datafeeds có lọc được theo shop id không, trả trường gì (giá, giảm, cập nhật lúc nào).
const TOKEN = process.env.AT_API_TOKEN || "";
const shops = (process.env.SHOPS || "88201679,1367869475,1754914").split(",").map((s) => s.trim()).filter(Boolean);
const H = { Authorization: "Token " + TOKEN, accept: "application/json" };
const pick = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => /shop|price|discount|sku|product_id|name|update|merchant|cate|url/i.test(k)).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 90) : v]));

async function get(q) {
  const r = await fetch("https://api.accesstrade.vn" + q, { headers: H });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, j, text: t.slice(0, 160) };
}

if (!TOKEN) { console.log("Thieu AT_API_TOKEN"); process.exit(2); }
const base = await get("/v1/datafeeds?domain=shopee.vn&limit=2");
console.log("base", base.status, "total", base.j?.total ?? "?", JSON.stringify(pick(base.j?.data?.[0])));
for (const shop of shops) {
  for (const p of ["shop_id", "shopid", "merchant_id", "seller_id"]) {
    const r = await get(`/v1/datafeeds?domain=shopee.vn&${p}=${shop}&limit=5`);
    const d = r.j?.data || [];
    const same = d.filter((x) => JSON.stringify(x).includes(String(shop))).length;
    console.log(shop, p, r.status, "total", r.j?.total ?? "?", "n", d.length, "khop_shop", same, d[0] ? JSON.stringify(pick(d[0])) : r.text);
  }
}
