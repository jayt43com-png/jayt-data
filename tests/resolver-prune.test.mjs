import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pruneResolverLinks} from '../scripts/build-snapshot.mjs';

const link = goPath => ({goPath, platform: 'tiki', status: 'verified'});
test('resolver links: referenced by the snapshot or by the two previous generations, nothing else', () => {
 const links = ['/go/a', '/go/b', '/go/c', '/go/d', '/go/e'].map(link);
 const first = pruneResolverLinks(links, JSON.stringify({x: '/go/a', y: ['/go/b']}), {});
 assert.deepEqual(first.links.map(l => l.goPath), ['/go/a', '/go/b']);
 assert.equal(first.referenced, 2);
 const second = pruneResolverLinks(links, JSON.stringify({x: '/go/c'}), first.state);
 assert.deepEqual(second.links.map(l => l.goPath), ['/go/a', '/go/b', '/go/c']);
 const third = pruneResolverLinks(links, JSON.stringify({x: '/go/d'}), second.state);
 assert.deepEqual(third.links.map(l => l.goPath), ['/go/a', '/go/b', '/go/c', '/go/d']);
 const fourth = pruneResolverLinks(links, JSON.stringify({x: '/go/e'}), third.state);
 assert.deepEqual(fourth.links.map(l => l.goPath), ['/go/c', '/go/d', '/go/e'], 'the oldest generation has aged out');
 assert.equal(pruneResolverLinks(links, '{}', {}).referenced, 0);
});