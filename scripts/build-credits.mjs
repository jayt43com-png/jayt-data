import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {creditsFor} from '../lib/image-registry.mjs';

export function buildCredits(registry, {now = Date.now(), fixtureOnly = false} = {}) {
 if (registry?.schema !== 'jayt-image-registry-v1' || !Array.isArray(registry.images)) throw Error('IMAGE_REGISTRY_INVALID');
 if (!Number.isFinite(now)) throw Error('IMAGE_CREDITS_TIME_INVALID');
 const images = creditsFor(registry.images, {now}).sort((a, b) =>
  a.creator.localeCompare(b.creator, 'vi') || a.url.localeCompare(b.url, 'en') ||
  a.sourceUrl.localeCompare(b.sourceUrl, 'en') || a.licenseUrl.localeCompare(b.licenseUrl, 'en'));
 return {fixtureOnly, images};
}

export async function runBuildCredits({root = '.', registry, now = Date.now(), fixtureOnly = false,
 outputFile = resolve(root, 'state/credits.json')} = {}) {
 registry ??= JSON.parse(await readFile(resolve(root, 'IMAGE_REGISTRY.json'), 'utf8'));
 const credits = buildCredits(registry, {now, fixtureOnly});
 await mkdir(dirname(outputFile), {recursive: true});
 await writeFile(outputFile + '.tmp', JSON.stringify(credits, null, 1) + '\n');
 await rename(outputFile + '.tmp', outputFile);
 return credits;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { await runBuildCredits(); }
 catch (error) { console.error(error.message); process.exitCode = 1; }
}
