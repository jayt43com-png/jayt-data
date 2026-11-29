import test from 'node:test';
import assert from 'node:assert/strict';
import {pruneResolverLinks} from '../scripts/build-snapshot.mjs';

test('previous generation is capped at 120 links', () => {
 const mk = n => ({goPath: '/go/snapshot-' + String(n).padStart(24, '0')});
 const links = Array.from({length: 400}, (_, i) => mk(i));
 const previous = links.slice(100).map(l => l.goPath);
 const out = pruneResolverLinks(links, links.slice(0, 5).map(l => l.goPath).join(' '), {current: [], previous});
 assert.equal(out.links.length, 5 + 120);
});
