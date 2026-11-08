import {inflateSync} from 'node:zlib';
import {spawn} from 'node:child_process';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const dimensions = (width, height) => {
 if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 16000000) throw Error('IMAGE_DIMENSIONS_LIMIT');
};
const paeth = (a, b, c) => { const p = a + b - c, x = Math.abs(p - a), y = Math.abs(p - b), z = Math.abs(p - c); return x <= y && x <= z ? a : y <= z ? b : c; };

// Dependency-free PNG decoder for 8-bit, non-interlaced feed/cache fixtures.
// Unsupported PNG layouts go to the explicitly configured host decoder.
export function decodePng(buffer) {
 if (!buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw Error('IMAGE_NOT_PNG');
 let width, height, color, palette, transparency, ended = false;
 const compressed = [];
 for (let offset = 8; offset + 12 <= buffer.length;) {
  const length = buffer.readUInt32BE(offset), type = buffer.toString('ascii', offset + 4, offset + 8), start = offset + 8;
  if (start + length + 4 > buffer.length) throw Error('IMAGE_PNG_TRUNCATED');
  const chunk = buffer.subarray(start, start + length);
  if (type === 'IHDR') {
   if (length !== 13 || width !== undefined) throw Error('IMAGE_PNG_INVALID');
   width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4); dimensions(width, height); color = chunk[9];
   if (chunk[8] !== 8 || chunk[10] || chunk[11] || chunk[12] || ![0, 2, 3, 4, 6].includes(color)) throw Error('IMAGE_DECODER_REQUIRED');
  } else if (type === 'PLTE') palette = chunk;
  else if (type === 'tRNS') transparency = chunk;
  else if (type === 'IDAT') compressed.push(chunk);
  else if (type === 'IEND') { ended = true; break; }
  offset = start + length + 4;
 }
 if (!ended || !width || !compressed.length || color === 3 && (!palette || palette.length % 3)) throw Error('IMAGE_PNG_INVALID');
 const channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color], stride = width * channels, expected = (stride + 1) * height;
 const raw = inflateSync(Buffer.concat(compressed), {maxOutputLength: expected});
 if (raw.length !== expected) throw Error('IMAGE_PNG_INVALID');
 const decoded = Buffer.alloc(stride * height), data = Buffer.alloc(width * height * 4);
 for (let y = 0; y < height; y++) {
  const filter = raw[y * (stride + 1)];
  if (filter > 4) throw Error('IMAGE_PNG_FILTER_INVALID');
  for (let x = 0; x < stride; x++) {
   const i = y * stride + x, a = x >= channels ? decoded[i - channels] : 0, b = y ? decoded[i - stride] : 0, c = y && x >= channels ? decoded[i - stride - channels] : 0;
   decoded[i] = raw[y * (stride + 1) + x + 1] + [0, a, b, Math.floor((a + b) / 2), paeth(a, b, c)][filter];
  }
 }
 for (let p = 0; p < width * height; p++) {
  const i = p * channels, out = p * 4;
  if (color === 3) {
   const index = decoded[i];
   if (index * 3 + 2 >= palette.length) throw Error('IMAGE_PNG_PALETTE_INVALID');
   data[out] = palette[index * 3]; data[out + 1] = palette[index * 3 + 1]; data[out + 2] = palette[index * 3 + 2]; data[out + 3] = transparency?.[index] ?? 255;
  } else {
   data[out] = decoded[i]; data[out + 1] = color === 0 || color === 4 ? decoded[i] : decoded[i + 1];
   data[out + 2] = color === 0 || color === 4 ? decoded[i] : decoded[i + 2];
   data[out + 3] = color === 6 ? decoded[i + 3] : color === 4 ? decoded[i + 1] : 255;
   if (color === 0 && transparency?.length === 2 && decoded[i] === transparency.readUInt16BE(0) ||
       color === 2 && transparency?.length === 6 && [0, 1, 2].every(c => decoded[i + c] === transparency.readUInt16BE(c * 2))) data[out + 3] = 0;
  }
 }
 return {width, height, data};
}

function runDecoder(command, args, input, limit) {
 return new Promise((resolve, reject) => {
  const child = spawn(command, ['-limit', 'memory', '128MiB', '-limit', 'map', '128MiB', ...args], {windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
  const chunks = []; let size = 0, failed = false;
  const timer = setTimeout(() => { failed = true; child.kill(); reject(Error('IMAGE_DECODER_TIMEOUT')); }, 15000);
  child.on('error', () => { clearTimeout(timer); failed = true; reject(Error('IMAGE_DECODER_REQUIRED')); });
  child.stdout.on('data', chunk => {
   size += chunk.length;
   if (size > limit) { failed = true; child.kill(); reject(Error('IMAGE_DECODER_OUTPUT_LIMIT')); }
   else chunks.push(chunk);
  });
  child.stderr.resume(); child.stdin.on('error', () => {});
  child.on('close', code => { clearTimeout(timer); if (!failed) code === 0 ? resolve(Buffer.concat(chunks)) : reject(Error('IMAGE_DECODE_FAILED')); });
  child.stdin.end(input);
 });
}

export async function decodeImage(buffer, {decoder = 'magick'} = {}) {
 if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_IMAGE_BYTES) throw Error('IMAGE_BYTES_LIMIT');
 const png = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
 const jpeg = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
 const webp = buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
 if (!png && !jpeg && !webp) throw Error('IMAGE_FORMAT_UNSUPPORTED');
 if (png) {
  try { return decodePng(buffer); } catch (error) { if (error.message !== 'IMAGE_DECODER_REQUIRED') throw error; }
 }
 if (!decoder) throw Error('IMAGE_DECODER_REQUIRED');
 const format = png ? 'png' : jpeg ? 'jpeg' : 'webp';
 const info = (await runDecoder(decoder, [format + ':-[0]', '-format', '%w %h', 'info:'], buffer, 100)).toString('ascii').trim();
 const [originalWidth, originalHeight] = info.split(' ').map(Number); dimensions(originalWidth, originalHeight);
 const data = await runDecoder(decoder, [format + ':-[0]', '-resize', '128x128!', '-alpha', 'on', '-depth', '8', 'rgba:-'], buffer, 128 * 128 * 4);
 if (data.length !== 128 * 128 * 4) throw Error('IMAGE_DECODE_FAILED');
 return {width: 128, height: 128, originalWidth, originalHeight, data};
}
