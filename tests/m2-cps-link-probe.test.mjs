import test from 'node:test';
import assert from 'node:assert/strict';
import {nextFlag, verdict, sampleAffLinks} from '../scripts/cps-link-probe.mjs';

const broken = {status: 'CPS_LINK_HONG', reachable: [], measured: 2};
const ok = {status: 'OK', reachable: ['github'], measured: 2};
test('one broken run does not hide; two in a row hide, OK restores', () => {
 const a = nextFlag({an: false}, broken, 't1');
 assert.equal(a.flag.an, false); assert.equal(a.flag.dem_hong, 1); assert.equal(a.changed, false);
 const b = nextFlag(a.flag, broken, 't2');
 assert.equal(b.flag.an, true); assert.equal(b.changed, true); assert.equal(b.flag.tu, 't2');
 const c = nextFlag(b.flag, broken, 't3');
 assert.equal(c.flag.an, true); assert.equal(c.changed, false);
 const d = nextFlag(c.flag, ok, 't4');
 assert.equal(d.flag.an, false); assert.equal(d.flag.dem_hong, 0); assert.equal(d.changed, true);
});
test('UNKNOWN (no source measured) keeps the flag as is', () => {
 const r = nextFlag({an: true, dem_hong: 3}, {status: 'UNKNOWN', reachable: null}, 't');
 assert.equal(r.flag.an, true); assert.equal(r.changed, false);
});
test('verdict: a source that reaches the product page makes it OK', () => {
 const src = (s, st) => ({source: s, calls: [{target: 'https://link.cps.onl/open-app?x', status: st}]});
 assert.equal(verdict([src('github', 403), src('cloudflare', 200)]).status, 'OK');
 assert.equal(verdict([src('github', 403), src('cloudflare', 403)]).status, 'CPS_LINK_HONG');
 assert.equal(verdict([{source: 'github', calls: []}]).status, 'UNKNOWN');
});
import {hostAllowed, followAffLink} from '../scripts/cps-link-probe.mjs';
test('aff chain only follows isclix / accesstrade / cellphones / cps.onl over https', async () => {
 assert.equal(hostAllowed('https://go.isclix.com/deep_link/1/2?url=x'), true);
 for (const bad of ['http://go.isclix.com/x', 'https://evil.com/', 'https://go.isclix.com.evil.com/', 'https://u:p@link.cps.onl/', 'https://link.cps.onl:8443/', 'javascript:alert(1)']) assert.equal(hostAllowed(bad), false, bad);
 let calls = 0;
 const fetchImpl = async () => { calls++; return new Response(null, {status: 302, headers: {location: 'https://evil.example/steal'}}); };
 const r = await followAffLink('https://go.isclix.com/deep_link/1/2?url=x', {fetchImpl});
 assert.equal(calls, 1); assert.equal(r.reached, false); assert.match(r.hops, /-1 evil\.example/);
});

test('lay mau: dem link toi san, tach hop dau 500 va trang dich', async () => {
 const fetchImpl = async url => {
  const h = new URL(url).hostname, bad = url.includes('hong');
  const res = (status, loc) => ({status, headers: {get: k => k === 'location' ? loc : null}, text: async () => ''});
  if (h === 'go.isclix.com') return bad ? res(500) : res(302, 'https://cellphones.com.vn/a.html');
  if (h === 'cellphones.com.vn') return url.includes('hong') ? res(404) : res(200);
  return res(200);
 };
 const s = await sampleAffLinks([
  {goPath: '/go/a', aff: 'https://go.isclix.com/deep_link/1/2?url=x', dest: 'https://cellphones.com.vn/a.html'},
  {goPath: '/go/b', aff: 'https://go.isclix.com/deep_link/1/2?url=hong', dest: 'https://cellphones.com.vn/hong.html'}
 ], {fetchImpl, sleep: async () => {}});
 assert.equal(s.n, 2); assert.equal(s.reached, 1);
 assert.deepEqual(s.firstHop, {302: 1, 500: 1}); assert.deepEqual(s.badDestStatus, {404: 1});
});