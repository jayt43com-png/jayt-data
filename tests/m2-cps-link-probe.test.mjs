import test from 'node:test';
import assert from 'node:assert/strict';
import {nextFlag, verdict} from '../scripts/cps-link-probe.mjs';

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