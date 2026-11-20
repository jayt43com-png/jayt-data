import {lstat, mkdir, open, readdir, writeFile} from 'node:fs/promises';
import {dirname, extname, relative, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';

const HEADER_BYTES = 64 * 1024;
const MARKERS = ['c2pa', 'jumbf', 'trainedAlgorithmicMedia',
 'compositeWithTrainedAlgorithmicMedia', 'midjourney', 'dall-e',
 'stable diffusion', 'firefly', 'imagen'];
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

// Marker presence is a review signal; absence does not prove an image is real.
export async function auditAiImageMarkers({root = '.'} = {}) {
 const base = resolve(root), directory = resolve(base, 'state/cloud/images');
 const report = {so_tep_quet: 0, so_tep_co_dau: 0, danh_sach: []};
 let info;
 try { info = await lstat(directory); }
 catch (error) { if (error.code === 'ENOENT') return report; throw error; }
 if (!info.isDirectory() || info.isSymbolicLink()) throw Error('IMAGE_DIRECTORY_INVALID');

 async function scan(dir) {
  const entries = await readdir(dir, {withFileTypes: true});
  entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const entry of entries) {
   const file = resolve(dir, entry.name);
   if (entry.isDirectory()) { await scan(file); continue; }
   if (!entry.isFile() || !IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
   const handle = await open(file, 'r');
   const header = Buffer.alloc(HEADER_BYTES);
   let length = 0;
   try {
    while (length < HEADER_BYTES) {
     const {bytesRead} = await handle.read(header, length, HEADER_BYTES - length, length);
     if (!bytesRead) break;
     length += bytesRead;
    }
   } finally { await handle.close(); }
   report.so_tep_quet++;
   const text = header.subarray(0, length).toString('latin1').toLowerCase();
   const markers = MARKERS.filter(marker => text.includes(marker.toLowerCase()));
   if (markers.length) report.so_tep_co_dau++;
   for (const marker of markers) report.danh_sach.push({file: relative(base, file).split(sep).join('/'), marker});
  }
 }
 await scan(directory);
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--root' || !args[1])) throw Error('Usage: --root <directory>');
  const root = args[1] ?? '.';
  const report = await auditAiImageMarkers({root});
  const output = resolve(root, 'state/out/ai-image-marker-audit.json');
  await mkdir(dirname(output), {recursive: true});
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  process.exitCode = report.so_tep_co_dau ? 2 : 0;
 } catch (error) { console.error('AI_IMAGE_MARKER_AUDIT_FAILED', error.message); process.exitCode = 1; }
}
