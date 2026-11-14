import {parseSpecs} from './spec-parser.mjs';

const text = value => typeof value === 'string' || typeof value === 'number' ? String(value).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ') : '';
const token = value => text(value).replace(/\s+/g, '');
function gtin(value) {
 const digits = text(value).replace(/[ -]/g, '');
 if (!/^(?:\d{8}|\d{12,14})$/.test(digits) || /^0+$/.test(digits)) return null;
 const sum = [...digits].reverse().reduce((total, digit, i) => total + Number(digit) * (i === 0 ? 1 : i % 2 ? 3 : 1), 0);
 return sum % 10 ? null : digits.padStart(14, '0');
}
function isbn13(value) {
 const isbn = text(value).replace(/[ -]/g, '').toUpperCase();
 if (/^\d{9}[\dX]$/.test(isbn)) {
  if ([...isbn].reduce((sum, c, i) => sum + (c === 'X' ? 10 : Number(c)) * (10 - i), 0) % 11) return null;
  const prefix = '978' + isbn.slice(0, 9);
  return prefix + (10 - [...prefix].reduce((sum, c, i) => sum + Number(c) * (i % 2 ? 3 : 1), 0) % 10) % 10;
 }
 if (!/^97[89]\d{10}$/.test(isbn) || [...isbn].reduce((sum, c, i) => sum + Number(c) * (i % 2 ? 3 : 1), 0) % 10) return null;
 return isbn;
}

// Literal identifiers only. Equal wattage or a similar title is not a model match.
export function canonicalIdentity(record) {
 const book = record.book || record.pdp?.book || {};
 const specs = [...(record.specs || []), ...(record.pdp?.specifications || []), ...parseSpecs(record.name, record.variant)];
 const values = (label, ...explicit) => [...new Set([...explicit, ...specs.filter(s => text(s.label) === label).map(s => s.value)].map(token).filter(Boolean))].sort();
 const variants = {
  capacity: values('dung lượng', record.capacity, record.storage, record.ram),
  plug: values('phích cắm', record.plug, record.plugType,
   record.name?.match(/\b(EU|US|UK|AU|CN)\s+Plug\b/iu)?.[1]),
  edition: values('ấn bản', record.edition, book.edition, book.publicationYear,
   record.name?.match(/(?:ấn bản|tái bản|edition)\s*[:#-]?\s*[\s\S]*/iu)?.[0]),
  cover: values('loại bìa', book.coverType), language: values('ngôn ngữ', record.language, book.language),
  color: values('màu sắc', record.color), power: values('công suất', record.power),
  variant: [record.variant && typeof record.variant === 'object' ?
   JSON.stringify(Object.fromEntries(Object.entries(record.variant).sort(([a], [b]) => a.localeCompare(b)))) : text(record.variant)].filter(Boolean)
 };
 const isbns = [...new Set([record.isbn, book.isbn, ...specs.filter(s => /^(isbn|isbn-13|isbn-10)$/i.test(s.label)).map(s => s.value)]
  .filter(value => value != null && value !== '').map(isbn13))];
 const isbn = isbns[0];
 const brands = values('thương hiệu', record.brand);
 if (!brands.length) {
  const literal = record.name?.match(/\b(Anker|Ugreen|Baseus)\b|Điện Quang/iu)?.[0];
  if (literal) brands.push(token(literal));
 }
 const models = values('mã model', record.model, record.modelCode, record.product_code, record.productCode,
  ...specs.filter(s => /^(model|mã sản phẩm)$/iu.test(s.label)).map(s => s.value));
 const gtins = [...new Set([record.gtin, record.gtin8, record.gtin12, record.gtin13, record.gtin14, record.barcode]
  .filter(value => value != null && value !== '').map(gtin))];
 const ambiguous = isbns.includes(null) || isbns.length > 1 || gtins.includes(null) || gtins.length > 1 ||
  (isbn && gtins.length && isbn.padStart(14, '0') !== gtins[0]) || brands.length > 1 || models.length > 1;
 const candidate = ambiguous ? null : isbn ? ['gtin', isbn.padStart(14, '0')] : gtins.length === 1 ? ['gtin', gtins[0]] :
  brands.length === 1 && models.length === 1 ? ['model', brands[0], models[0]] : null;
 const confidence = !candidate ? 0 : candidate[0] === 'model' ? 0.9 : 1;
 const base = confidence >= 0.9 ? candidate : null;
 return {base, variants, key: base ? JSON.stringify([base, variants]) : null};
}

export function canonicalGroupKey(record) {
 return canonicalIdentity(record).key || JSON.stringify(['listing', record.platform || record.domain || '', record.id]);
}

export function matchCanonicalProducts(records) {
 const groups = new Map();
 for (const record of records) {
  const key = canonicalGroupKey(record);
  if (!groups.has(key)) groups.set(key, {canonical_group_key: key, records: []});
  groups.get(key).records.push(record);
 }
 return [...groups.values()];
}
