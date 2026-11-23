import test from 'node:test';
import assert from 'node:assert/strict';
import {campaignBrowserPass} from '../lib/truth-and-affiliate-guard.mjs';

const now = Date.parse('2026-11-23T09:00:00Z');
const START = 'https://s.lazada.vn/s.ZaWB0J';
const FINAL = 'https://pages.lazada.vn/wow/gcp/route/lazada/vn/upr_1000345_lazada/channel/vn/upr-router/vn?hybrid=1&exlaz=e_7fE88XphNUNsbdaDA0DvZJn9Ji3%2FSTAWDAo3';
const good = () => ({affiliate_url: START, affiliateEvidence: {provider: 'LAZAFFILIATE', memberId: '262501305', issuedLink: START},
  browser_trace: {mode: 'BROWSER', fixtureOnly: false, start_url: START, steps: [START, FINAL], final_url: FINAL, checked_at: '2026-11-23T08:30:00Z'}});
const edit = fn => { const c = good(); fn(c); return c; };
const pass = (c, o = {}) => campaignBrowserPass(c, {now, issuedLinks: new Set([c.affiliate_url]), traces: new Map([[c.affiliate_url, c.browser_trace]]), ...o});

test('good browser trace PASSES', () => assert.deepEqual(pass(good()), {status: 'PASS', reason: null, link: START}));

test('negative cases are HELD with a reason', () => {
  const cases = [
    ['EXLAZ_MISSING', c => { c.browser_trace.steps[1] = c.browser_trace.final_url = 'https://pages.lazada.vn/wow/x?hybrid=1'; }],
    ['EXLAZ_MISSING', c => { c.browser_trace.steps[1] = c.browser_trace.final_url = 'https://pages.lazada.vn/wow/x?exlaz='; }],
    ['EXLAZ_MISSING', c => { c.browser_trace.steps[1] = c.browser_trace.final_url = 'https://pages.lazada.vn/wow/x?exlaz=a&exlaz=b'; }],
    ['HOP_OUTSIDE_LAZADA', c => { c.browser_trace.steps[1] = c.browser_trace.final_url = 'https://evil.example/x?exlaz=e_1'; }],
    ['HOP_OUTSIDE_LAZADA', c => { c.browser_trace.steps[1] = c.browser_trace.final_url = 'https://lazada.vn.evil.example/x?exlaz=e_1'; }],
    ['HOP_OUTSIDE_LAZADA', c => { c.browser_trace.steps = [START, 'https://tracker.example/r', FINAL]; }],
    ['FINAL_HOST_INVALID', c => { c.browser_trace.steps[1] = c.browser_trace.final_url = 'https://s.lazada.vn/s.Other?exlaz=e_1'; }],
    ['FINAL_HOST_INVALID', c => { c.browser_trace.final_url = 'https://pages.lazada.vn/other?exlaz=e_1'; }],
    ['HOP_CHAIN_INVALID', c => { c.browser_trace.steps = [START]; }],
    ['HOP_CHAIN_INVALID', c => { c.browser_trace.steps = [START, FINAL, FINAL, FINAL, FINAL]; }],
    ['HOP_CHAIN_INVALID', c => { c.browser_trace.steps = [FINAL, FINAL]; }],
    ['AFFILIATE_OWNERSHIP_UNVERIFIED', c => { delete c.affiliateEvidence; }],
    ['AFFILIATE_OWNERSHIP_UNVERIFIED', c => { c.affiliateEvidence.memberId = '999'; }],
    ['AFFILIATE_OWNERSHIP_UNVERIFIED', c => { c.affiliateEvidence.provider = 'ACCESSTRADE'; }],
    ['AFFILIATE_OWNERSHIP_UNVERIFIED', c => { c.affiliateEvidence.issuedLink = 'https://s.lazada.vn/s.Different'; }],
    ['TRACE_STALE', c => { c.browser_trace.checked_at = '2026-11-22T08:00:00Z'; }],
    ['TRACE_STALE', c => { c.browser_trace.checked_at = '2026-11-23T10:00:00Z'; }],
    ['TRACE_STALE', c => { c.browser_trace.checked_at = 'bad'; }],
    ['TRACE_NOT_FOR_THIS_LINK', c => { c.browser_trace.start_url = 'https://s.lazada.vn/s.Other'; }],
    ['TRACE_NOT_FOR_THIS_LINK', c => { c.browser_trace.mode = 'HOST'; }],
    ['TRACE_NOT_FOR_THIS_LINK', c => { delete c.browser_trace; }],
    ['START_LINK_INVALID', c => { c.affiliate_url = c.affiliateEvidence.issuedLink = c.browser_trace.start_url = c.browser_trace.steps[0] = START + '?t=h5&sub_id1=jayt'; }],
    ['START_LINK_INVALID', c => { c.affiliate_url = c.affiliateEvidence.issuedLink = c.browser_trace.start_url = c.browser_trace.steps[0] = 'https://www.lazada.vn/s.ZaWB0J'; }]
  ];
  for (const [reason, fn] of cases) assert.deepEqual(pass(edit(fn)), {status: 'HELD', reason}, reason + ' ' + fn.toString());
});

test('Codex review 23/11: trust boundary, permissions, clock, timestamps, foreign target, inherited props', () => {
  assert.equal(campaignBrowserPass(good(), {now}).reason, 'LINK_NOT_ISSUED_BY_COLLECTOR', 'no issued set');
  assert.equal(pass(good(), {issuedLinks: new Set(['https://s.lazada.vn/s.Other'])}).reason, 'LINK_NOT_ISSUED_BY_COLLECTOR', 'self-declared link not issued');
  assert.equal(pass(good(), {issuedLinks: [START]}).reason, 'LINK_NOT_ISSUED_BY_COLLECTOR', 'must be a Set');
  const cfg = over => ({channels: {lazaffiliate: {memberId: '262501305', campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED', ...over}}});
  assert.equal(pass(good(), {config: cfg({})}).status, 'PASS');
  for (const over of [{campaign: 'REVOKED'}, {publication: 'HELD'}, {link: 'NOT_VERIFIED'}, {memberId: undefined}]) assert.equal(pass(good(), {config: cfg(over)}).reason, 'CAMPAIGN_PERMISSION_NOT_GRANTED', JSON.stringify(over));
  assert.equal(campaignBrowserPass(good(), {now: NaN, issuedLinks: new Set([START])}).reason, 'CLOCK_INVALID');
  assert.equal(campaignBrowserPass(good(), {now: Infinity, issuedLinks: new Set([START])}).reason, 'CLOCK_INVALID');
  for (const fx of [undefined, true, 'true', 'false', 0]) assert.equal(pass(edit(c => { if (fx === undefined) delete c.browser_trace.fixtureOnly; else c.browser_trace.fixtureOnly = fx; })).reason, 'TRACE_NOT_FOR_THIS_LINK', String(fx));
  assert.equal(pass(edit(c => { c.browser_trace.checked_at = '2026-11-23 08:30:00'; })).reason, 'TRACE_STALE', 'no timezone');
  assert.equal(pass(edit(c => { c.browser_trace.checked_at = '2026-11-22T09:00:00.001Z'; })).status, 'PASS', '24h minus 1ms');
  assert.equal(pass(edit(c => { c.browser_trace.checked_at = '2026-11-22T08:59:59.999Z'; })).reason, 'TRACE_STALE', '24h plus 1ms');
  const inherited = Object.create(good()); assert.equal(pass(inherited).reason, 'START_LINK_INVALID', 'inherited props ignored');
  const protoTrace = good(); protoTrace.browser_trace = Object.create(good().browser_trace); assert.equal(pass(protoTrace).reason, 'TRACE_NOT_FOR_THIS_LINK');
  for (const bad of ['http://s.lazada.vn/s.ZaWB0J', 'https://user@s.lazada.vn/s.ZaWB0J', 'https://s.lazada.vn:444/s.ZaWB0J', 'https://s.lazada.vn./s.ZaWB0J', 'https://s.lazada.vn/s.ZaWB0J#x', 'https://s.lazada.vn.evil.example/s.ZaWB0J'])
    assert.equal(pass(edit(c => { c.affiliate_url = c.affiliateEvidence.issuedLink = c.browser_trace.start_url = c.browser_trace.steps[0] = bad; }), {issuedLinks: new Set([bad]), traces: new Map([[bad, good().browser_trace]])}).reason, 'START_LINK_INVALID', bad);
});
test('Design round 3: link returned is only the issued link; trace is compared, never decoded; non-canonical or odd trace URLs are HELD', () => {
  const c = good();
  assert.equal(campaignBrowserPass(c, {now, issuedLinks: new Set([START])}).reason, 'TRACE_NOT_FOR_THIS_LINK', 'card-embedded trace alone is not accepted');
  assert.equal(campaignBrowserPass(c, {now, issuedLinks: new Set([START]), traces: {get: () => c.browser_trace}}).reason, 'TRACE_NOT_FOR_THIS_LINK', 'must be a real Map');
  assert.equal(pass(good()).link, START);
  const fin = u => edit(x => { x.browser_trace.steps[1] = x.browser_trace.final_url = u; });
  // never pass: BOM / zero-width / tab / newline anywhere in a trace URL (parser would strip them => not canonical)
  for (const u of ['https://pages.lazada.vn\uFEFF.evil.example/p?exlaz=e_1', 'https://pages.lazada.vn\u200B.evil.example/p?exlaz=e_1', 'https://pages.lazada.vn\u00AD.evil.example/p?exlaz=e_1', 'https://pages.lazada.vn\t.evil.example/p?exlaz=e_1', 'https://pages.lazada.vn\n.evil.example/p?exlaz=e_1', 'https://pages.lazada.vn/p?exlaz=e_\u200B1', 'https://PAGES.lazada.vn/p?exlaz=e_1', ' https://pages.lazada.vn/p?exlaz=e_1', 'https://pages.lazada.vn/p?exlaz=e_1\u2028'])
    assert.equal(pass(fin(u)).status, 'HELD', JSON.stringify(u));
  // foreign hosts and shapes: HELD by host/userinfo/port/scheme rules
  for (const u of ['https://lazada.vn.evil.example/p?exlaz=e_1', 'https://evil.example/p?exlaz=e_1', 'https://user@pages.lazada.vn/p?exlaz=e_1', 'https://pages.lazada.vn:444/p?exlaz=e_1', 'http://pages.lazada.vn/p?exlaz=e_1', 'https://pages.lazada.vn./p?exlaz=e_1'])
    assert.equal(pass(fin(u)).status, 'HELD', u);
  // query contents are not interpreted: an encoded value is neither decoded nor scanned, and the returned link is still only the issued one
  const ok = pass(fin('https://pages.lazada.vn/r?exlaz=e_1&url=' + [0, 1, 2, 3, 4, 5].reduce(s => encodeURIComponent(s), 'https://evil.example/p')));
  assert.deepEqual(ok, {status: 'PASS', reason: null, link: START});
  assert.ok(!JSON.stringify(ok).includes('evil'));
  // steps/final must match exactly
  assert.equal(pass(edit(x => { x.browser_trace.final_url = x.browser_trace.final_url + 'x'; })).reason, 'FINAL_HOST_INVALID');
  assert.equal(pass(edit(x => { x.browser_trace.steps[1] = 5; })).reason, 'HOP_CHAIN_INVALID');
  assert.equal(pass(edit(x => { delete x.browser_trace.final_url; })).reason, 'HOP_NOT_CANONICAL');
});
test('Codex round 4 findings: encoded exlaz name, sparse steps, inherited config, impossible date, same-family invisible host', () => {
  const fin = u => edit(x => { x.browser_trace.steps[1] = x.browser_trace.final_url = u; });
  assert.equal(pass(fin('https://pages.lazada.vn/p?%65xlaz=e_1')).reason, 'EXLAZ_MISSING');
  assert.equal(pass(fin('https://pages.lazada.vn/p?exlaz=e_1&%65xlaz=e_2')).reason, 'EXLAZ_MISSING');
  const sparse = edit(x => { x.browser_trace.steps = [START, , FINAL]; x.browser_trace.steps.length = 3; });
  assert.equal(pass(sparse).status, 'HELD');
  const missingFinal = edit(x => { x.browser_trace.steps = new Array(2); x.browser_trace.steps[0] = START; });
  assert.equal(pass(missingFinal).status, 'HELD');
  const cfg = {channels: {lazaffiliate: {memberId: '262501305', campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD', link: 'ISSUED_LINK_REQUIRED'}}};
  assert.equal(pass(good(), {config: cfg}).status, 'PASS');
  assert.equal(pass(good(), {config: Object.create(cfg)}).reason, 'CAMPAIGN_PERMISSION_NOT_GRANTED');
  assert.equal(campaignBrowserPass(edit(x => { x.browser_trace.checked_at = '2026-11-31T08:30:00Z'; }), {now: Date.parse('2026-12-01T09:00:00Z'), issuedLinks: new Set([START]), traces: new Map([[START, edit(x => { x.browser_trace.checked_at = '2026-11-31T08:30:00Z'; }).browser_trace]])}).reason, 'TRACE_STALE');
  for (const u of ['https://pages.la\u00ADzada.vn/p?exlaz=e_1', 'https://pages.la\u200Bzada.vn/p?exlaz=e_1', 'https://pages.lazada.vn/p?exlaz=e_1\uFEFF'])
    assert.equal(pass(fin(u)).reason, 'HOP_NOT_CANONICAL', JSON.stringify(u));
});