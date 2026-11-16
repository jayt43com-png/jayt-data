import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {harvestImages, writeImageBundle, gateHarvestImages} from './image-auto-harvester.mjs';
import {AUTO_OWNER, photoCredits} from '../lib/image-auto-gate.mjs';
import {buildDealImageLedger, buildBookImageLedger} from './deal-image-ledger-job.mjs';

// Deal pictures from the official feed (QD-05). The generic harvester is all-or-nothing: one
// item without a passing picture holds the whole bundle. Here the items that fail download,
// quality or redirect checks are DROPPED from the ledger (and so from the deal shelf, which now
// only shows cards with a proven picture); the rest is gated again and written atomically.
const clean = value => String(value).replace(/^﻿/, '');
const json = async (file, fallback) => { try { return JSON.parse(clean(await readFile(file, 'utf8'))); } catch (error) { if (error.code === 'ENOENT' && fallback !== undefined) return fallback; throw error; } };

export async function runDealImageJob({root = '.', now = Date.now(), transport, decoder = process.env.JAYT_IMAGE_DECODER ?? (process.platform === 'linux' ? 'convert' : 'magick'), maxItems = 160} = {}) {
 const input = await json(root + '/state/cloud/snapshot-input.json');
 const rights = await json(root + '/config/deal-image-rights.json');
 const ledger = buildDealImageLedger(input.catalog, rights, {now, traffic: input.traffic, brandPriceReferences: input.brandPriceReferences ?? []});
 const books = await json(root + '/state/books.status.json', undefined);
 const items = [...ledger.items.slice(0, maxItems), ...(books && !books.fixtureOnly ? buildBookImageLedger(books, rights) : [])];
 if (!items.length) return {status: 'NEEDS_DATA', reason: 'NO_DEAL_CANDIDATES', skipped: ledger.skipped};
 const harvestInput = {schema: ledger.schema, fixtureOnly: false, items};
 const stored = await json(root + '/state/cloud/images/IMAGE_REGISTRY.json', await json(root + '/IMAGE_REGISTRY.json', {schema: 'jayt-image-registry-v1', images: []}));
 // Deal pictures are re-harvested every run (prices and feed rows change): drop the previous deal records, keep other kinds.
 const registry = {...stored, images: (stored.images ?? []).filter(image => !(image.owner === AUTO_OWNER && (image.kind === 'deal' || image.kind === 'book')))};
 const result = await harvestImages(harvestInput, {registry, transport, decoder, now});
 const have = new Set(result.registry.images.filter(image => image.owner === AUTO_OWNER).map(image => image.itemId));
 const kept = items.filter(item => have.has(item.id));
 const keptInput = {...harvestInput, items: kept};
 if (!kept.length) return {status: 'HELD', reason: 'NO_IMAGE_PASSED', considered: items.length};
 const gate = gateHarvestImages(result.registry, keptInput, {now});
 if (gate.status !== 'PASS') return {status: 'HELD', reason: 'IMAGE_GATE_HELD', failures: gate.failures.slice(0, 10), considered: items.length, kept: kept.length};
 const credits = photoCredits(result.registry, keptInput);
 await writeImageBundle([
  [root + '/state/cloud/images/deal-image-ledger.json', keptInput],
  [root + '/state/cloud/images/IMAGE_REGISTRY.json', result.registry],
  [root + '/state/cloud/images/photo-credits.json', credits]]);
 const byPlatform = {};
 for (const item of kept) byPlatform[item.product.platform] = (byPlatform[item.product.platform] ?? 0) + 1;
 const reasons = {};
 for (const failure of result.failures) reasons[failure.reason] = (reasons[failure.reason] ?? 0) + 1;
 return {status: 'READY', considered: items.length, kept: kept.length, dropped: items.length - kept.length, byPlatform, dropReasons: reasons};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { const result = await runDealImageJob(); console.log(JSON.stringify(result)); if (result.status === 'HELD') process.exitCode = 2; }
 catch (error) { console.error('DEAL_IMAGE_JOB_FAILED', error.message); process.exitCode = 1; }
}
