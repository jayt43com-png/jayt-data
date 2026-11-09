import {mkdir, writeFile, rename} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// BS-04 is the inventory authority. TCH/Agoda are offer filters, not extra logos.
export const BRANDS_24 = [
 ['shopee', 'Shopee'], ['lazada', 'Lazada'], ['tiktokshop', 'TikTok Shop'], ['tiki', 'Tiki'], ['cellphones', 'CellphoneS'],
 ['baseus', 'Baseus'], ['ugreen', 'UGREEN'], ['logitech', 'Logitech'], ['samsung', 'Samsung'],
 ['highlands', 'Highlands'], ['phela', 'Phê La'], ['starbucks', 'Starbucks'],
 ['gogi', 'GoGi'], ['kichi', 'Kichi'], ['manwah', 'Manwah'], ['poseidon', 'Poseidon'], ['isushi', 'iSushi'], ['sumo', 'Sumo'], ['everyhalf', 'Every Half'],
 ['cgv', 'CGV'], ['metiz', 'Metiz'], ['galaxy', 'Galaxy'], ['vexere', 'Vexere'], ['kimdong', 'NXB Kim Đồng']
];

export function brandLogoManifest() {
 if (BRANDS_24.length !== 24 || new Set(BRANDS_24.map(([id]) => id)).size !== 24) throw Error('BRAND_INVENTORY_INVALID');
 return {schema: 'jayt-brand-logos-24-v1', inventorySource: 'docs-argon/SO_Y_TUONG_CHU_TICH.md#BS-04',
  total: 24, available: 0, missing: 24,
  display: {width: 96, height: 32, preserveAspectRatio: 'xMidYMid meet', fit: 'contain'},
  brands: BRANDS_24.map(([id, name]) => ({id, name, status: 'CHUA_CO', svgPath: null,
   sourceUrl: null, license: null, licenseSourceUrl: null, viewBox: null, aspectRatio: null,
   reason: 'Chưa có SVG kèm nguồn và quyền sử dụng đã xác minh; thu logo giao riêng theo ghi chú 09/11.'}))};
}

export async function writeBrandLogoManifest(root = '.') {
 const file = resolve(root, 'state/out/brand-logos-24.json');
 const manifest = brandLogoManifest();
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(manifest, null, 1) + '\n');
 await rename(file + '.tmp', file);
 return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 await writeBrandLogoManifest();
 console.log('24/24 thương hiệu; logo chưa xác minh: CHUA_CO');
}
