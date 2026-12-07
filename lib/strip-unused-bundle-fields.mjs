import {mkdir, rename, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';

export const REDIRECT_REPORTS_SCHEMA = 'jayt-snapshot-route-redirect-reports-v1';

/**
 * Step 1 bundle slimming (no Worker or web UI changes required):
 * - Strips `redirect_report` from `bundle.routes[]` and returns full routes for sidecar export.
 * - Strips `nearest_alternative` from `bundle.snapshot.copyFields.shelves[]`.
 * Never mutates the input bundle; preserves all counts, deals, coupons, images, prices, and links.
 */
export function stripUnusedBundleFields(bundle) {
 const stats = {
  routesTotal: 0,
  strippedRedirectReports: 0,
  routesWithReport: 0,
  strippedNearestAlternatives: 0
 };
 if (!bundle || typeof bundle !== 'object') {
  return {bundle, redirectReports: null, stats};
 }

 let nextRoutes = bundle.routes;
 let redirectReports = null;
 if (Array.isArray(bundle.routes)) {
  stats.routesTotal = bundle.routes.length;
  const slimRoutes = [];
  const fullRoutes = [];
  for (const route of bundle.routes) {
   if (!route || typeof route !== 'object') {
    slimRoutes.push(route);
    fullRoutes.push(route);
    continue;
   }
   fullRoutes.push({...route});
   if (Object.prototype.hasOwnProperty.call(route, 'redirect_report')) {
    if (route.redirect_report !== null && route.redirect_report !== undefined) {
     stats.routesWithReport++;
    }
    stats.strippedRedirectReports++;
    const {redirect_report: _dropped, ...slimRoute} = route;
    slimRoutes.push(slimRoute);
   } else {
    slimRoutes.push({...route});
   }
  }
  nextRoutes = slimRoutes;
  redirectReports = {
   schema: REDIRECT_REPORTS_SCHEMA,
   generatedAt: typeof bundle.generatedAt === 'string' ? bundle.generatedAt : null,
   totalRoutes: bundle.routes.length,
   routesWithReport: stats.routesWithReport,
   routes: fullRoutes
  };
 }

 let nextSnapshot = bundle.snapshot;
 if (bundle.snapshot && typeof bundle.snapshot === 'object') {
  const copyFields = bundle.snapshot.copyFields;
  if (copyFields && typeof copyFields === 'object' && Array.isArray(copyFields.shelves)) {
   const slimCopyShelves = copyFields.shelves.map(entry => {
    if (!entry || typeof entry !== 'object') return entry;
    if (!Object.prototype.hasOwnProperty.call(entry, 'nearest_alternative')) return {...entry};
    stats.strippedNearestAlternatives++;
    const {nearest_alternative: _dropped, ...rest} = entry;
    return rest;
   });
   nextSnapshot = {
    ...bundle.snapshot,
    copyFields: {
     ...copyFields,
     shelves: slimCopyShelves
    }
   };
  }
 }

 const nextBundle = {
  ...bundle,
  ...(bundle.routes !== undefined ? {routes: nextRoutes} : {}),
  ...(bundle.snapshot !== undefined ? {snapshot: nextSnapshot} : {})
 };

 return {bundle: nextBundle, redirectReports, stats};
}

export async function writeRouteRedirectReports(filePath, payload) {
 if (typeof filePath !== 'string' || !filePath.trim()) {
  throw new TypeError('REDIRECT_REPORTS_PATH_REQUIRED');
 }
 if (!payload || typeof payload !== 'object') {
  throw new TypeError('REDIRECT_REPORTS_PAYLOAD_REQUIRED');
 }
 await mkdir(dirname(filePath), {recursive: true});
 const tmpPath = `${filePath}.tmp`;
 await writeFile(tmpPath, JSON.stringify(payload) + '\n', 'utf8');
 await rename(tmpPath, filePath);
 return filePath;
}
