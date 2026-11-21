import {createHash} from 'node:crypto';
import {canonicalIdentity} from './canonical-matcher.mjs';

// V2-10704: a stable id for "the same product" across listings and platforms. Literal identifiers only (GTIN, brand + model fields, or a brand and a
// model code written in the title); a similar title is never a match. Nothing identifiable -> null with a reason, never a guessed id.
const BRANDS = ['Apple', 'Samsung', 'Xiaomi', 'Oppo', 'Realme', 'Vivo', 'Sony', 'LG', 'Panasonic', 'Hitachi', 'Toshiba', 'Aqua', 'Electrolux', 'Sharp', 'Philips', 'Daikin', 'Casper', 'Midea', 'Sunhouse', 'Kangaroo', 'Asus', 'Acer', 'Dell', 'HP', 'Lenovo', 'MSI', 'Logitech', 'Anker', 'Ugreen', 'Baseus', 'JBL', 'Marshall', 'Garmin', 'Huawei', 'Honor', 'Nokia', 'Canon', 'Nikon', 'Fujifilm', 'GoPro', 'DJI', 'Lock&Lock'];
const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd');
const UNIT = /^\d+(?:GB|TB|MB|MAH|KG|HZ|W|ML|L|INCH|CM|MM|HP|BTU|KW)$/i;
const brandsIn = name => [...new Set(BRANDS.filter(brand => new RegExp('(?<![A-Za-z0-9])' + brand.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&') + '(?![A-Za-z0-9])', 'i').test(fold(name))).map(brand => brand.toLowerCase()))];
const modelsIn = name => [...new Set((fold(name).match(/(?<![A-Za-z0-9])[A-Z0-9][A-Z0-9-]{3,}(?![A-Za-z0-9-])/g) ?? [])
 .filter(token => /[A-Z]/.test(token) && /\d/.test(token) && token.replace(/-/g, '').length >= 5 && !UNIT.test(token) && !/^(?:19|20)\d{2}$/.test(token))
 .map(token => token.replace(/-/g, '')))];
const none = reason => ({canonical_group_id: null, canonical_group_reason: reason});

export function canonicalGroupId(record) {
 if (!record || typeof record !== 'object') return none('RECORD_INVALID');
 const identity = canonicalIdentity(record), spec = JSON.stringify(identity.variants);
 let brand, model, matched;
 if (identity.base?.[0] === 'gtin') [brand, model, matched] = ['gtin', identity.base[1], 'gtin'];
 else if (identity.base?.[0] === 'model') [brand, model, matched] = [identity.base[1], identity.base[2], 'brand_model_fields'];
 else {
  const brands = brandsIn(record.name), models = modelsIn(record.name);
  if (brands.length > 1 || models.length > 1) return none('NHIEU_BRAND_HOAC_MODEL_TRONG_TIEU_DE');
  if (!brands.length || !models.length) return none('THIEU_BRAND_HOAC_MA_MODEL');
  [brand, model, matched] = [brands[0], models[0].toLowerCase(), 'title_literal'];
 }
 const id = 'cg_' + createHash('sha1').update([brand, model, spec].join('|')).digest('hex').slice(0, 12);
 return {canonical_group_id: id, canonical_group_basis: {brand, model, spec, matched_by: matched}};
}
