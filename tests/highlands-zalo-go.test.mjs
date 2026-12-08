import test from 'node:test';
import assert from 'node:assert/strict';
import {brandGoRedirects, HIGHLANDS_ZALO_GO} from '../scripts/export-studio-bundle.mjs';

const res = (status, location) => ({status, headers: {get: k => k === 'location' ? location : null}});

test('brandGoRedirects: 302 to go.isclix.com -> true; 503, 404, other host or network error -> false', async () => {
 assert.equal(HIGHLANDS_ZALO_GO, '/go/brand-highlands-zalo');
 const seen = [];
 const ok = async (url, opts) => { seen.push([url, opts.redirect]); return res(302, 'https://go.isclix.com/deep_link/v6/7056405346456083290/6709203674879803188?url=x'); };
 assert.equal(await brandGoRedirects(HIGHLANDS_ZALO_GO, {origin: 'https://jayt43.com', fetchImpl: ok}), true);
 assert.deepEqual(seen, [['https://jayt43.com/go/brand-highlands-zalo', 'manual']]);
 assert.equal(await brandGoRedirects(HIGHLANDS_ZALO_GO, {fetchImpl: async () => res(503, null)}), false);
 assert.equal(await brandGoRedirects(HIGHLANDS_ZALO_GO, {fetchImpl: async () => res(404, null)}), false);
 assert.equal(await brandGoRedirects(HIGHLANDS_ZALO_GO, {fetchImpl: async () => res(302, 'https://evil.example/x')}), false);
 assert.equal(await brandGoRedirects(HIGHLANDS_ZALO_GO, {fetchImpl: async () => { throw Error('net'); }}), false);
});