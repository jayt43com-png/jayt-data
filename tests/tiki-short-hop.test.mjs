import test from 'node:test';
import assert from 'node:assert/strict';
import {redirectResultPass, affiliateHopAllowed} from '../lib/truth-and-affiliate-guard.mjs';
import {traceAffiliate} from '../scripts/redirect-evidence.mjs';

const source = 'https://tiki.vn/sach-ielts-p415822.html?spid=118954';
const dest = 'https://tiki.vn/sach-ielts-p415822.html?spid=118954&utm_source=accesstrade&utm_medium=tiki-aff&utm_campaign=AFF_X';
const start = 'https://go.isclix.com/deep_link/7056405346456083290?url=' + encodeURIComponent(source);
const chain = ['https://go.isclix.com/deep_link/v2/62/7056405346456083290', 'https://click.accesstrade.vn/adv.php', 'https://ti.ki/add/TNWGVSKG'];
function result(overrides = {}) {
  const urls = overrides.urls ?? [start, ...chain];
  const steps = urls.map((url, index) => ({url, status: index === urls.length - 1 ? 200 : 302, location: urls[index + 1] ?? null}));
  return {source_url: source, start_url: urls[0], steps, final_url: urls.at(-1), http_status: 200, status: 'PASS', page_check: 'URL_REACHED', destination_url: dest, ...overrides.fields};
}
// guardRecord inside redirectResultPass needs the affiliate evidence shape; reuse traceAffiliate with a fake transport for the end-to-end cases.
function http(urls, body) {
  const map = new Map(urls.map((url, index) => [url, urls[index + 1]]));
  return {async get(url) {
    const next = map.get(url);
    if (next) return {status: 302, headers: {location: next}};
    return {status: 200, headers: {location: null}, page_check: 'URL_REACHED', ...body};
  }};
}
const record = {platform: 'tiki', product_url: source, aff_link: start};

test('only the exact ti.ki host is an allowed hop, and only for tiki', () => {
  assert.equal(affiliateHopAllowed('https://ti.ki/add/x', 'tiki'), true);
  assert.equal(affiliateHopAllowed('https://ti.ki.evil.com/add/x', 'tiki'), false);
  assert.equal(affiliateHopAllowed('https://evil.ti.ki/add/x', 'tiki'), false);
  assert.equal(affiliateHopAllowed('https://ti.ki/add/x', 'shopee'), false);
  assert.equal(affiliateHopAllowed('https://ti.ki/add/x', 'cellphones'), false);
});

test('ti.ki passes after isclix and accesstrade when the page names the same tiki.vn product', async () => {
  const urls = [start, ...chain];
  const traced = await traceAffiliate(record, {http: http(urls, {destination_url: dest})});
  assert.equal(traced.status, 'PASS', traced.reason);
  assert.equal(redirectResultPass(traced, 'tiki'), true);
});

test('ti.ki naming a different product is blocked', async () => {
  const urls = [start, ...chain];
  const other = 'https://tiki.vn/sach-khac-p999999.html?spid=118954&utm_source=accesstrade&utm_medium=tiki-aff';
  const traced = await traceAffiliate(record, {http: http(urls, {destination_url: other})});
  assert.notEqual(traced.status, 'PASS');
  const wrongSpid = 'https://tiki.vn/sach-ielts-p415822.html?spid=1&utm_source=accesstrade&utm_medium=tiki-aff';
  assert.notEqual((await traceAffiliate(record, {http: http(urls, {destination_url: wrongSpid})})).status, 'PASS');
});

test('no destination evidence, fake tiki host or missing tracking is blocked', async () => {
  const urls = [start, ...chain];
  assert.notEqual((await traceAffiliate(record, {http: http(urls, {})})).status, 'PASS');
  const fake = 'https://tiki.vn.evil.com/sach-ielts-p415822.html?spid=118954&utm_source=accesstrade&utm_medium=tiki-aff';
  assert.notEqual((await traceAffiliate(record, {http: http(urls, {destination_url: fake})})).status, 'PASS');
  const bare = 'https://tiki.vn/sach-ielts-p415822.html?spid=118954';
  assert.notEqual((await traceAffiliate(record, {http: http(urls, {destination_url: bare})})).status, 'PASS');
});

test('ti.ki lookalike host is never fetched or accepted', async () => {
  const urls = [start, chain[0], chain[1], 'https://ti.ki.evil.com/add/x'];
  const traced = await traceAffiliate(record, {http: http(urls, {destination_url: dest})});
  assert.equal(traced.reason, 'UNSAFE_REDIRECT');
});

test('ti.ki without both isclix and accesstrade hops before it is blocked', () => {
  const noClick = result({urls: [start, 'https://go.isclix.com/deep_link/v2/62/7056405346456083290', 'https://ti.ki/add/X']});
  assert.equal(redirectResultPass(noClick, 'tiki'), false);
  const noIsclix = result({urls: ['https://click.accesstrade.vn/adv.php', 'https://ti.ki/add/X'], fields: {start_url: 'https://click.accesstrade.vn/adv.php'}});
  assert.equal(redirectResultPass(noIsclix, 'tiki'), false);
  const reversed = result({urls: [chain[1], chain[0], 'https://ti.ki/add/X'], fields: {start_url: chain[1]}});
  assert.equal(redirectResultPass(reversed, 'tiki'), false);
});

test('ti.ki is not accepted for other channels', () => {
  assert.equal(redirectResultPass(result(), 'cellphones'), false);
  assert.equal(redirectResultPass(result(), 'shopee'), false);
});

// ---- CellphoneS: AccessTrade click page with meta-refresh destination ----
const cSource = 'https://cellphones.com.vn/fujifilm-instax-mini-single-pack-10.html';
const cDest = cSource + '?utm_medium=aff&utm_source=accesstrade&aff_sid=ABC&atnct1=x';
const cStart = 'https://go.isclix.com/deep_link/7056405346456083290/6259155740535091857?url=' + encodeURIComponent(cSource);
const cChain = [cStart, 'https://go.isclix.com/deep_link/v2/3049/7056405346456083290?url=x', 'https://click.accesstrade.vn/internal_cl.php?at_source=deep_link'];
const cRecord = {platform: 'cellphones', product_url: cSource, aff_link: cStart};

test('cellphones click page passes when its meta refresh names the same product with the aff utm pair', async () => {
  const traced = await traceAffiliate(cRecord, {http: http(cChain, {destination_url: cDest})});
  assert.equal(traced.status, 'PASS', traced.reason);
  assert.equal(redirectResultPass(traced, 'cellphones'), true);
});

test('cellphones click page is blocked for another product, fake host, missing tracking or no destination', async () => {
  const bad = [
    'https://cellphones.com.vn/khac.html?utm_medium=aff&utm_source=accesstrade',
    'https://cellphones.com.vn.evil.com/fujifilm-instax-mini-single-pack-10.html?utm_medium=aff&utm_source=accesstrade',
    cSource,
    cSource + '?utm_medium=aff',
    cSource + '?utm_medium=affiliates&utm_source=accesstrade',
    null];
  for (const destination_url of bad) assert.notEqual((await traceAffiliate(cRecord, {http: http(cChain, {destination_url})})).status, 'PASS', String(destination_url));
});

test('cellphones click page needs go.isclix.com first, a single click hop and the exact internal_cl.php path', () => {
  const make = (urls, fields = {}) => result({urls, fields: {source_url: cSource, destination_url: cDest, start_url: urls[0], ...fields}});
  assert.equal(redirectResultPass(make(cChain), 'cellphones'), true);
  assert.equal(redirectResultPass(make(['https://click.accesstrade.vn/internal_cl.php?a'], {}), 'cellphones'), false);
  assert.equal(redirectResultPass(make([cChain[0], cChain[2], cChain[2] + '&b=1']), 'cellphones'), false);
  assert.equal(redirectResultPass(make([cChain[0], cChain[1], 'https://click.accesstrade.vn/adv.php']), 'cellphones'), true);
  assert.equal(redirectResultPass(make([cChain[0], cChain[1], 'https://click.accesstrade.vn/other.php']), 'cellphones'), false);
  assert.equal(redirectResultPass(make(cChain), 'tiki'), false);
});

test('a repeated redirect never passes', async () => {
  const loop = {async get() { return {status: 302, headers: {location: cStart}}; }};
  assert.equal((await traceAffiliate(cRecord, {http: loop})).reason, 'REDIRECT_LOOP');
});

