import {createHash} from 'node:crypto';
import {isUtf8} from 'node:buffer';
import {readdir, readFile} from 'node:fs/promises';
import {join} from 'node:path';

const sha256 = value => createHash('sha256').update(value).digest('hex');
// Atomic-write leftovers and editor swap/backup files are not published output.
const temporary = name => /\.(?:tmp|temp)(?:$|-[^.]+$)|\.(?:swp|swo)$|~$|^\.#|^#.*#$/i.test(name);

// Keep binary bytes intact; normalize only UTF-8 text without NUL bytes.
function normalized(bytes) {
 return isUtf8(bytes) && !bytes.includes(0) ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n')) : bytes;
}

export async function hashDirectoryFiles(directory) {
 const files = [];
 async function visit(current, prefix = '') {
  const entries = await readdir(current, {withFileTypes: true});
  for (const entry of entries) {
   if (temporary(entry.name)) continue;
   const relative = prefix + entry.name, absolute = join(current, entry.name);
   if (entry.isDirectory()) await visit(absolute, relative + '/');
   else if (entry.isFile()) files.push([relative, sha256(normalized(await readFile(absolute)))]);
   else throw Error('DIR_HASH_UNSUPPORTED_ENTRY: ' + relative);
  }
 }
 await visit(directory);
 // Code-unit ordering is independent of locale, filesystem and creation order.
 files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
 return Object.fromEntries(files);
}

export async function dirHash(directory) {
 const files = await hashDirectoryFiles(directory), hash = createHash('sha256');
 for (const name of Object.keys(files).sort()) {
  // JSON framing includes the relative name, so renames and splits also differ.
  hash.update(JSON.stringify([name, files[name]]) + '\n');
 }
 return hash.digest('hex');
}
