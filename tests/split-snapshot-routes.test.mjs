import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
 DEFAULT_SPLIT_ROUTES_PATH,
 isSplitRoutesEnabled,
 splitSnapshotBundleRoutes,
 writeSplitSnapshotArtifacts
} from '../lib/split-snapshot-routes.mjs';

const SNAPSHOT_GO_PATH_RE = /^\/go\/snapshot-([0-9a-f]{24})$/;

function normalizeSnapshotRoutesRefPath(rawPath) {
 if (typeof rawPath !== 'string') return null;
 if (!rawPath || rawPath !== rawPath.trim() || rawPath.includes('..') || !/^\/?data\/[a-zA-Z0-9._-]+\.json$/.test(rawPath)) return null;
 return rawPath.startsWith('/') ? rawPath : '/' + rawPath;
}

function isValidSnapshotRoutesRef(ref) {
 if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return false;
 if (!normalizeSnapshotRoutesRefPath(ref.path)) return false;
 if (typeof ref.buildId !== 'string' || !ref.buildId || ref.buildId.length > 128) return false;
 if (ref.buildId !== ref.buildId.trim() || /[\x00-\x1f\x7f\s]/.test(ref.buildId)) return false;
 return Number.isInteger(ref.count) && ref.count >= 0;
}

async function hydrateStaticSnapshotBundleRoutes(parsed, env, origin, signal) {
 if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
 if (Array.isArray(parsed.routes) || parsed.routesRef === undefined) return parsed;
 const ref = parsed.routesRef;
 if (!isValidSnapshotRoutesRef(ref)) return null;
 if (parsed.buildId !== undefined && parsed.buildId !== ref.buildId) return null;
 const assetPath = normalizeSnapshotRoutesRefPath(ref.path);
 if (!assetPath || typeof origin !== 'string' || !origin || typeof env?.ASSETS?.fetch !== 'function') return null;
 let routesUrl;
 try {
  const u = new URL(assetPath, origin);
  if (u.pathname !== assetPath) return null;
  routesUrl = u.toString();
 } catch {
  return null;
 }
 let res;
 try {
  res = await env.ASSETS.fetch(new Request(routesUrl, signal ? { method: 'GET', signal } : { method: 'GET' }));
 } catch {
  signal?.throwIfAborted();
  return null;
 }
 if (!res?.ok) {
  res?.body?.cancel?.().catch(() => {});
  return null;
 }
 const clRaw = res.headers?.get?.('Content-Length');
 const cl = clRaw ? Number(clRaw) : NaN;
 if (Number.isFinite(cl) && cl > 12 * 1024 * 1024) {
  res?.body?.cancel?.().catch(() => {});
  return null;
 }
 let routesDoc;
 try {
  const routesText = await res.text();
  if (routesText.length > 12 * 1024 * 1024) return null;
  routesDoc = JSON.parse(routesText);
 } catch {
  signal?.throwIfAborted();
  return null;
 }
 if (!routesDoc || typeof routesDoc !== 'object' || Array.isArray(routesDoc)) return null;
 if (typeof routesDoc.buildId !== 'string' || routesDoc.buildId !== ref.buildId) return null;
 if (!Array.isArray(routesDoc.routes) || routesDoc.routes.length !== ref.count) return null;
 if (!Number.isInteger(routesDoc.count) || routesDoc.count !== ref.count) return null;
 const expectedGeneratedAt = parsed.generatedAt ?? parsed.snapshot?.generatedAt;
 if (expectedGeneratedAt !== undefined && routesDoc.generatedAt !== expectedGeneratedAt) return null;
 if (routesDoc.generatedAt !== undefined && parsed.snapshot?.generatedAt !== undefined && routesDoc.generatedAt !== parsed.snapshot.generatedAt) return null;
 return { ...parsed, routes: routesDoc.routes };
}

function createStaticSnapshotReader(hydrateStudioBundle = (value) => value) {
 const STATIC_BUNDLE_MEMO = { key: null, value: null };
 async function readStaticSnapshotBundle(env, origin, signal) {
  try {
   if (STATIC_BUNDLE_MEMO.value && STATIC_BUNDLE_MEMO.key === 'ASSET') return STATIC_BUNDLE_MEMO.value;
   const res = await env?.ASSETS?.fetch(new Request(new URL('/data/site-snapshot-bundle.json', origin), signal ? { signal } : undefined));
   if (!res?.ok) {
    res?.body?.cancel?.().catch(() => {});
    return null;
   }
   const clRaw = res.headers?.get?.('Content-Length');
   const cl = clRaw ? Number(clRaw) : NaN;
   if (Number.isFinite(cl) && cl > 12 * 1024 * 1024) {
    res?.body?.cancel?.().catch(() => {});
    return null;
   }
   const text = await res.text();
   if (text.length > 12 * 1024 * 1024) return null;
   const parsed = hydrateStudioBundle(JSON.parse(text));
   const value = await hydrateStaticSnapshotBundleRoutes(parsed, env, origin, signal);
   if (!value) return null;
   STATIC_BUNDLE_MEMO.key = 'ASSET'; STATIC_BUNDLE_MEMO.value = value;
   return value;
  } catch {
   signal?.throwIfAborted();
   return null;
  }
 }
 return { STATIC_BUNDLE_MEMO, readStaticSnapshotBundle };
}

function makeFixtureBundle() {
 const generatedAt = '2026-12-06T12:00:00.000Z';
 const hash1 = '0123456789abcdef01234567';
 const hash2 = 'fedcba9876543210fedcba98';
 const dest1 = 'https://shopee.vn/item-1';
 const dest2 = 'https://www.lazada.vn/products/item-2.html';
 return {
  generatedAt,
  resolver: { generatedAt },
  snapshot: {
   generatedAt,
   shelves: [{ id: 'shelf-1', items: [{ goPath: `/go/snapshot-${hash1}` }, { goPath: `/go/snapshot-${hash2}` }] }]
  },
  routes: [
   {
    goPath: `/go/snapshot-${hash1}`,
    status: 'verified',
    fixtureOnly: false,
    platform: 'shopee',
    destination_url: dest1,
    aff_link: `https://go.jayt.example/click?url=${encodeURIComponent(dest1)}`
   },
   {
    goPath: `/go/snapshot-${hash2}`,
    status: 'verified',
    fixtureOnly: false,
    platform: 'lazada',
    destination_url: dest2,
    aff_link: `https://go.jayt.example/click?url=${encodeURIComponent(dest2)}`
   }
  ]
 };
}

function buildRouteHashMap(bundle) {
 const map = Object.create(null);
 for (const r of bundle?.routes ?? []) {
  const m = typeof r?.goPath === 'string' ? SNAPSHOT_GO_PATH_RE.exec(r.goPath) : null;
  if (!m) continue;
  map[m[1]] = { aff_link: r.aff_link, destination_url: r.destination_url, platform: r.platform };
 }
 return map;
}

function makeMockAssetsEnv(assetMap) {
 const calls = [];
 return {
  calls,
  assetMap,
  env: {
   ASSETS: {
    async fetch(req) {
     const url = new URL(req.url);
     calls.push(url.pathname);
     if (!Object.hasOwn(assetMap, url.pathname)) {
      return new Response('Not Found', { status: 404 });
     }
     const payload = assetMap[url.pathname];
     if (typeof payload === 'string') {
      return new Response(payload, { status: 200, headers: { 'content-type': 'application/json' } });
     }
     return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
    }
   }
  }
 };
}

test('(a) co tat: dau ra deepEqual truoc va va chi ghi 1 tep goi chinh', async () => {
 assert.equal(isSplitRoutesEnabled({}), false);
 assert.equal(isSplitRoutesEnabled({ BUNDLE_SPLIT_ROUTES: '0' }), false);

 const beforePatch = makeFixtureBundle();
 const inputCopy = structuredClone(beforePatch);
 const result = splitSnapshotBundleRoutes(inputCopy, { env: {} });

 assert.equal(result.split, false);
 assert.equal(result.routesPayload, null);
 assert.equal(result.routesPath, null);
 assert.equal(Object.hasOwn(result.bundle, 'routesRef'), false);
 assert.deepEqual(result.bundle, beforePatch);

 const tmpDir = await mkdtemp(join(tmpdir(), 'jayt-split-off-'));
 try {
  const bundleFilePath = join(tmpDir, 'site-snapshot-bundle.json');
  const written = await writeSplitSnapshotArtifacts({
   outDataDir: tmpDir,
   bundleFilePath,
   bundle: structuredClone(beforePatch),
   options: { env: { BUNDLE_SPLIT_ROUTES: '0' } }
  });
  assert.equal(written.split, false);
  assert.equal(written.routesFilePath, null);
  const files = (await readdir(tmpDir)).sort();
  assert.deepEqual(files, ['site-snapshot-bundle.json']);
  const raw = await readFile(bundleFilePath, 'utf8');
  assert.equal(raw, JSON.stringify(beforePatch) + '\n');
  assert.deepEqual(JSON.parse(raw), beforePatch);
 } finally {
  await rm(tmpDir, { recursive: true, force: true });
 }
});

test('(b) co bat: cong kiem chay truoc khi tach, ghi du 2 tep khong sot tmp va count/buildId khop', async () => {
 assert.equal(isSplitRoutesEnabled({ BUNDLE_SPLIT_ROUTES: '1' }), true);

 const original = makeFixtureBundle();
 const tmpDir = await mkdtemp(join(tmpdir(), 'jayt-split-on-'));
 try {
  const bundleFilePath = join(tmpDir, 'site-snapshot-bundle.json');
  let validatedFullBundle = false;
  const written = await writeSplitSnapshotArtifacts({
   outDataDir: tmpDir,
   bundleFilePath,
   bundle: structuredClone(original),
   options: {
    env: { BUNDLE_SPLIT_ROUTES: '1' },
    validateRoutes(fullBundle) {
     assert.equal(Array.isArray(fullBundle.routes), true);
     assert.equal(Object.hasOwn(fullBundle, 'routesRef'), false);
     validatedFullBundle = true;
     return [];
    }
   }
  });

  assert.equal(validatedFullBundle, true);
  assert.equal(written.split, true);
  assert.equal(written.routesPath, DEFAULT_SPLIT_ROUTES_PATH);

  const files = (await readdir(tmpDir)).sort();
  assert.deepEqual(files, ['site-snapshot-bundle.json', 'site-snapshot-routes.json']);

  const mainRaw = await readFile(bundleFilePath, 'utf8');
  const routesRaw = await readFile(join(tmpDir, 'site-snapshot-routes.json'), 'utf8');
  assert.ok(mainRaw.endsWith('\n'));
  assert.ok(routesRaw.endsWith('\n'));

  const mainDoc = JSON.parse(mainRaw);
  const routesDoc = JSON.parse(routesRaw);

  assert.equal(Object.hasOwn(mainDoc, 'routes'), false);
  assert.deepEqual(mainDoc.snapshot, original.snapshot);
  assert.equal(mainDoc.routesRef.path, DEFAULT_SPLIT_ROUTES_PATH);
  assert.equal(mainDoc.routesRef.count, original.routes.length);
  assert.equal(typeof mainDoc.routesRef.buildId, 'string');
  assert.ok(mainDoc.routesRef.buildId.length > 0);

  assert.equal(routesDoc.buildId, mainDoc.routesRef.buildId);
  assert.equal(routesDoc.generatedAt, original.generatedAt);
  assert.equal(routesDoc.count, mainDoc.routesRef.count);
  assert.equal(routesDoc.routes.length, original.routes.length);
  assert.deepEqual(routesDoc.routes, original.routes);
 } finally {
  await rm(tmpDir, { recursive: true, force: true });
 }

 const badDir = await mkdtemp(join(tmpdir(), 'jayt-split-bad-'));
 try {
  const bundleFilePath = join(badDir, 'site-snapshot-bundle.json');
  await assert.rejects(
   () => writeSplitSnapshotArtifacts({
    outDataDir: badDir,
    bundleFilePath,
    bundle: { ...original, routes: null },
    options: { env: { BUNDLE_SPLIT_ROUTES: '1' } }
   }),
   /ROUTES_INVALID/
  );
  await assert.rejects(
   () => writeSplitSnapshotArtifacts({
    outDataDir: badDir,
    bundleFilePath,
    bundle: { ...original, routes: [original.routes[0], original.routes[0]] },
    options: { env: { BUNDLE_SPLIT_ROUTES: '1' } }
   }),
   /DUPLICATE_ROUTE_HASH/
  );
  await assert.rejects(
   () => writeSplitSnapshotArtifacts({
    outDataDir: badDir,
    bundleFilePath,
    bundle: { ...original, routes: [{ ...original.routes[0], status: 'draft' }] },
    options: { env: { BUNDLE_SPLIT_ROUTES: '1' } }
   }),
   /ROUTE_ENTRY_INVALID/
  );
  assert.deepEqual(await readdir(badDir), []);
 } finally {
  await rm(badDir, { recursive: true, force: true });
 }
});

test('(c) readStaticSnapshotBundle voi ASSETS gia: dang cu, dang tach, buildId lech -> null va khong ghi memo', async () => {
 const inlineBundle = makeFixtureBundle();
 const splitOut = splitSnapshotBundleRoutes(makeFixtureBundle(), {
  env: { BUNDLE_SPLIT_ROUTES: '1' }
 });

 // 1. Dang cu (routes mang noi tuyen): khong doc tep routes, ghi memo sau khi thanh cong
 {
  const { STATIC_BUNDLE_MEMO, readStaticSnapshotBundle } = createStaticSnapshotReader();
  const { env, calls } = makeMockAssetsEnv({
   '/data/site-snapshot-bundle.json': inlineBundle
  });
  const first = await readStaticSnapshotBundle(env, 'https://jayt.example');
  assert.deepEqual(calls, ['/data/site-snapshot-bundle.json']);
  assert.deepEqual(first, inlineBundle);
  assert.equal(STATIC_BUNDLE_MEMO.key, 'ASSET');
  assert.equal(STATIC_BUNDLE_MEMO.value, first);

  const second = await readStaticSnapshotBundle(env, 'https://jayt.example');
  assert.equal(second, first);
  assert.equal(calls.length, 1);
 }

 // 2. Dang tach: doc ca 2 tep, ghep bang route giong dang cu, ghi memo va dung lai
 {
  const { STATIC_BUNDLE_MEMO, readStaticSnapshotBundle } = createStaticSnapshotReader();
  const { env, calls } = makeMockAssetsEnv({
   '/data/site-snapshot-bundle.json': splitOut.bundle,
   '/data/site-snapshot-routes.json': splitOut.routesPayload
  });
  const first = await readStaticSnapshotBundle(env, 'https://jayt.example');
  assert.deepEqual(calls, ['/data/site-snapshot-bundle.json', '/data/site-snapshot-routes.json']);
  assert.ok(first);
  assert.deepEqual(first.routes, inlineBundle.routes);
  assert.deepEqual(buildRouteHashMap(first), buildRouteHashMap(inlineBundle));
  assert.equal(STATIC_BUNDLE_MEMO.key, 'ASSET');
  assert.equal(STATIC_BUNDLE_MEMO.value, first);

  const second = await readStaticSnapshotBundle(env, 'https://jayt.example');
  assert.equal(second, first);
  assert.equal(calls.length, 2);
 }

 // 3. buildId lech -> tra null, STATIC_BUNDLE_MEMO khong bi ghi, lan sau khop thi doc lai thanh cong
 {
  const { STATIC_BUNDLE_MEMO, readStaticSnapshotBundle } = createStaticSnapshotReader();
  const mock = makeMockAssetsEnv({
   '/data/site-snapshot-bundle.json': splitOut.bundle,
   '/data/site-snapshot-routes.json': { ...splitOut.routesPayload, buildId: 'routes-khac-phien-ban' }
  });
  const failed = await readStaticSnapshotBundle(mock.env, 'https://jayt.example');
  assert.equal(failed, null);
  assert.equal(STATIC_BUNDLE_MEMO.key, null);
  assert.equal(STATIC_BUNDLE_MEMO.value, null);

  mock.assetMap['/data/site-snapshot-routes.json'] = splitOut.routesPayload;
  const recovered = await readStaticSnapshotBundle(mock.env, 'https://jayt.example');
  assert.ok(recovered);
  assert.deepEqual(recovered.routes, inlineBundle.routes);
  assert.equal(STATIC_BUNDLE_MEMO.key, 'ASSET');
  assert.equal(STATIC_BUNDLE_MEMO.value, recovered);
 }

 // 4. Cac ca loi khac (count lech, generatedAt lech, 404, JSON hong, duong dan .., env null) deu tra null va khong ghi memo
 const failureMaps = [
  {
   '/data/site-snapshot-bundle.json': splitOut.bundle,
   '/data/site-snapshot-routes.json': { ...splitOut.routesPayload, routes: splitOut.routesPayload.routes.slice(0, 1) }
  },
  {
   '/data/site-snapshot-bundle.json': splitOut.bundle,
   '/data/site-snapshot-routes.json': { ...splitOut.routesPayload, generatedAt: '2026-01-01T00:00:00.000Z' }
  },
  {
   '/data/site-snapshot-bundle.json': splitOut.bundle
  },
  {
   '/data/site-snapshot-bundle.json': splitOut.bundle,
   '/data/site-snapshot-routes.json': '{corrupt-json'
  },
  {
   '/data/site-snapshot-bundle.json': {
    ...splitOut.bundle,
    routesRef: { ...splitOut.bundle.routesRef, path: '../secret.json' }
   },
   '/data/site-snapshot-routes.json': splitOut.routesPayload
  }
 ];

 for (const assetMap of failureMaps) {
  const { STATIC_BUNDLE_MEMO, readStaticSnapshotBundle } = createStaticSnapshotReader();
  const { env } = makeMockAssetsEnv(assetMap);
  const res = await readStaticSnapshotBundle(env, 'https://jayt.example');
  assert.equal(res, null);
  assert.equal(STATIC_BUNDLE_MEMO.key, null);
  assert.equal(STATIC_BUNDLE_MEMO.value, null);
 }

 {
  const { STATIC_BUNDLE_MEMO, readStaticSnapshotBundle } = createStaticSnapshotReader();
  assert.equal(await readStaticSnapshotBundle(null, 'https://jayt.example'), null);
  assert.equal(STATIC_BUNDLE_MEMO.key, null);
  assert.equal(STATIC_BUNDLE_MEMO.value, null);
 }
});
