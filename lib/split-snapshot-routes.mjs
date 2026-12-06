import { createHash } from 'node:crypto';
import { rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

export const DEFAULT_SPLIT_ROUTES_PATH = 'data/site-snapshot-routes.json';

const SAFE_ROUTES_PATH_RE = /^\/?data\/[a-zA-Z0-9._-]+\.json$/;
const SNAPSHOT_GO_PATH_RE = /^\/go\/snapshot-([0-9a-f]{24})$/;

function isSafeHttpsUrl(raw) {
 if (typeof raw !== 'string' || !raw || raw.length > 4096) return false;
 if (/[\x00-\x1f\x7f\u2028\u2029\s]/.test(raw) || raw !== raw.trim()) return false;
 let u;
 try {
  u = new URL(raw);
 } catch {
  return false;
 }
 if (u.protocol !== 'https:' || u.username || u.password || u.port || !u.hostname) return false;
 return u.href.length <= 4096 && !/[\x00-\x1f\x7f\s]/.test(u.href);
}

export function isSplitRoutesEnabled(env = process.env) {
 return env?.BUNDLE_SPLIT_ROUTES === '1';
}

export function normalizeRoutesAssetPath(rawPath) {
 if (typeof rawPath !== 'string') return null;
 const trimmed = rawPath.trim();
 if (!trimmed || trimmed !== rawPath || trimmed.includes('..') || !SAFE_ROUTES_PATH_RE.test(trimmed)) {
  return null;
 }
 return trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
}

export function isValidRoutesRef(ref) {
 if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return false;
 if (!normalizeRoutesAssetPath(ref.path)) return false;
 if (typeof ref.buildId !== 'string' || !ref.buildId || ref.buildId.length > 128) return false;
 if (ref.buildId !== ref.buildId.trim() || /[\x00-\x1f\x7f\s]/.test(ref.buildId)) return false;
 return Number.isInteger(ref.count) && ref.count >= 0;
}

export function validateSnapshotRoutesForSplit(bundle) {
 if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
  return ['BUNDLE_INVALID'];
 }
 if (!Array.isArray(bundle.routes)) {
  return ['ROUTES_INVALID'];
 }
 const errors = new Set();
 const routeSet = new Set();
 for (const route of bundle.routes) {
  if (!route || typeof route !== 'object' || Array.isArray(route)) {
   errors.add('ROUTE_ENTRY_INVALID');
   continue;
  }
  const m = typeof route.goPath === 'string' ? SNAPSHOT_GO_PATH_RE.exec(route.goPath) : null;
  if (!m) {
   errors.add('ROUTE_ENTRY_INVALID');
   continue;
  }
  const hash = m[1];
  if (routeSet.has(hash)) {
   errors.add('DUPLICATE_ROUTE_HASH');
  } else {
   routeSet.add(hash);
  }
  if (
   route.status !== 'verified' ||
   route.fixtureOnly !== false ||
   !isSafeHttpsUrl(route.aff_link) ||
   !isSafeHttpsUrl(route.destination_url)
  ) {
   errors.add('ROUTE_ENTRY_INVALID');
  }
 }
 return [...errors];
}

export function computeRoutesBuildId(bundle, routes) {
 if (
  typeof bundle?.buildId === 'string' &&
  bundle.buildId.length > 0 &&
  bundle.buildId.length <= 128 &&
  bundle.buildId === bundle.buildId.trim() &&
  !/[\x00-\x1f\x7f\s]/.test(bundle.buildId)
 ) {
  return bundle.buildId;
 }
 const generatedAt = typeof bundle?.generatedAt === 'string'
  ? bundle.generatedAt
  : (typeof bundle?.snapshot?.generatedAt === 'string' ? bundle.snapshot.generatedAt : '');
 const digest = createHash('sha256')
  .update(generatedAt)
  .update('\n')
  .update(JSON.stringify(Array.isArray(routes) ? routes : []))
  .digest('hex')
  .slice(0, 16);
 return `routes-${digest}`;
}

export function splitSnapshotBundleRoutes(bundle, options = {}) {
 const opts = options && typeof options === 'object' ? options : {};
 if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
  throw new Error('BUNDLE_INVALID');
 }
 if (!Array.isArray(bundle.routes)) {
  throw new Error('ROUTES_INVALID');
 }
 const env = opts.env ?? process.env;
 if (!isSplitRoutesEnabled(env)) {
  return {
   split: false,
   bundle,
   routesPayload: null,
   routesPath: null
  };
 }
 if (opts.skipDefaultValidation !== true) {
  const defaultErrors = validateSnapshotRoutesForSplit(bundle);
  if (defaultErrors.length > 0) {
   throw new Error(`ROUTES_INVALID:${defaultErrors.join(',')}`);
  }
 }
 if (typeof opts.validateRoutes === 'function') {
  const validationErrors = opts.validateRoutes(bundle);
  if (Array.isArray(validationErrors) && validationErrors.length > 0) {
   throw new Error(`ROUTES_INVALID:${validationErrors.join(',')}`);
  }
 }
 const routesPath = normalizeRoutesAssetPath(opts.routesPath ?? DEFAULT_SPLIT_ROUTES_PATH);
 if (!routesPath) {
  throw new Error('ROUTES_PATH_INVALID');
 }
 const buildId = typeof opts.buildId === 'string' && opts.buildId.trim()
  ? opts.buildId.trim()
  : computeRoutesBuildId(bundle, bundle.routes);
 const { routes, ...rest } = bundle;
 const routesRef = {
  path: routesPath,
  buildId,
  count: routes.length
 };
 if (!isValidRoutesRef(routesRef)) {
  throw new Error('ROUTES_REF_INVALID');
 }
 const generatedAt = bundle.generatedAt ?? bundle.snapshot?.generatedAt ?? null;
 const mainBundle = {
  ...rest,
  routesRef
 };
 const routesPayload = {
  buildId,
  generatedAt,
  count: routes.length,
  routes
 };
 return {
  split: true,
  bundle: mainBundle,
  routesPayload,
  routesPath
 };
}

async function writeFileAtomic(targetPath, content) {
 const tmpPath = `${targetPath}.tmp`;
 await writeFile(tmpPath, content, 'utf8');
 await rename(tmpPath, targetPath);
}

export async function writeSplitSnapshotArtifacts({
 outDataDir,
 outputRoot,
 bundleFilePath,
 routesFilePath,
 bundle,
 options = {},
 serialize = (value) => JSON.stringify(value) + '\n'
}) {
 if (typeof bundleFilePath !== 'string' || !bundleFilePath) {
  throw new Error('BUNDLE_FILE_PATH_INVALID');
 }
 const prepared = splitSnapshotBundleRoutes(bundle, options);
 if (prepared.split) {
  const resolvedRoutesPath = routesFilePath
   ?? (outDataDir
    ? join(outDataDir, basename(prepared.routesPath))
    : (outputRoot
     ? resolve(outputRoot, prepared.routesPath)
     : join(dirname(bundleFilePath), basename(prepared.routesPath))));
  await writeFileAtomic(resolvedRoutesPath, serialize(prepared.routesPayload));
  await writeFileAtomic(bundleFilePath, serialize(prepared.bundle));
  return {
   ...prepared,
   bundleFilePath,
   routesFilePath: resolvedRoutesPath
  };
 }
 await writeFileAtomic(bundleFilePath, serialize(prepared.bundle));
 return {
  ...prepared,
  bundleFilePath,
  routesFilePath: null
 };
}
