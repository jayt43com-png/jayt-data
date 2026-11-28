import {readFile} from 'node:fs/promises';
import {partnerMarketplaceSample, now} from '../../../fixtures/partner-marketplace.sample.mjs';

// Synthetic source pages and redirect witnesses; never evidence of live offers.
export {now};
export async function offersFixture() {
 const sample = await partnerMarketplaceSample();
 const seed = JSON.parse(await readFile(new URL('../V2-10307/public-page.json', import.meta.url), 'utf8'));
 const records = sample.records.filter(row => row.platform === 'shopee' && /Agoda|Vexere|GoGi|Golden Gate/.test(row.name))
  .map(row => ({...row, source: 'fixture', observed_at: row.observed_at ?? row.observedAt}));
 const wallets = ['vnpay', 'momo', 'zalopay'].map((provider, index) => {
  const source = structuredClone(seed.config.sources[0]);
  const observed_at = new Date(now).toISOString();
  source.provider = provider;
  source.source_url = `https://${provider}.vn/fixture-only`;
  source.rights = {allowed: true, usage: 'fixture', evidence_url: `https://${provider}.vn/fixture-permission`, observed_at};
  source.robots = {allowed: true, source_url: `https://${provider}.vn/robots.txt`, observed_at};
  for (const key of ['title', 'product_url', 'scope']) source.template[key] = {start: `<${key}>`, end: `</${key}>`};
  const link = sample.links.filter(row => row.platform === 'shopee')[index];
  const title = `${provider === 'vnpay' ? 'VNPAY' : provider === 'momo' ? 'MoMo' : 'ZaloPay'} giảm 30k`;
  const conditions = 'Mẫu kiểm thử. Thanh toán bằng ví, đơn từ 300k, mọi ngành và mọi khách hàng.';
  const html = `<article class="wallet-offer"><id>TESTONLY-${provider}</id><code>VI30</code><conditions>${conditions}</conditions><expires>${new Date(now + 3600000).toISOString()}</expires><platforms>shopee</platforms><title>${title}</title><product_url>${link.destination_url}</product_url><scope>platform_wide</scope></article>`;
  return {source, html, link, title, conditions, observed_at};
 });
 return {fixtureOnly: true, records, links: sample.links, wallets};
}
