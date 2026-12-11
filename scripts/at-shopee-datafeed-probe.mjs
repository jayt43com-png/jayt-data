// 11/12 M2 probe (GET only, counts only, no token in output): does AccessTrade datafeeds return Shopee products
// with a shop id and a real discount on the GitHub runner? Feeds (B): deep deals from shops that have live codes.
const token = String(process.env.ACCESSTRADE_API_TOKEN || '').trim();
if (!token) { console.log('ATSP ' + JSON.stringify({status: 'NO_TOKEN'})); process.exit(0); }
const H = {headers: {Authorization: 'token ' + token, Accept: 'application/json'}};
for (const q of ['domain=shopee.vn', 'campaign=4751584435713464237', 'merchant=shopee']) {
 const out = {q};
 try {
  const r = await fetch(`https://api.accesstrade.vn/v1/datafeeds?${q}&limit=50&page=1`, {...H, signal: AbortSignal.timeout(30000)});
  out.http = r.status;
  const j = await r.json().catch(() => ({}));
  const a = Array.isArray(j?.data) ? j.data : [];
  out.rows = a.length; out.total = j?.total ?? j?.count ?? null;
  out.keys = Object.keys(a[0] || {}).join(',');
  out.shop_in_url = a.filter(x => /product\/\d+\/\d+|i\.\d+\.\d+/.test(String(x.url || x.link || x.aff_link || ''))).length;
  out.disc30 = a.filter(x => Number(x.discount_rate ?? x.discount ?? 0) >= 30 || (Number(x.price) > 0 && Number(x.discount) > 0 && Number(x.discount) <= Number(x.price) * 0.7)).length;
  out.sample = String(a[0]?.url || a[0]?.link || '').replace(/[?#].*$/, '').slice(0, 90);
 } catch (e) { out.err = String(e.message).slice(0, 80); }
 console.log('ATSP ' + JSON.stringify(out));
}
