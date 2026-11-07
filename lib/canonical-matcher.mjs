import {parseSpecs} from './spec-parser.mjs';

const text = value => typeof value === 'string' || typeof value === 'number' ? String(value).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ') : '';
const token = value => text(value).replace(/\s+/g, '');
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
   record.name?.match(/(?:ấn bản|tái bản|edition)\s*[:#-]?\s*[\p{L}\p{N}-]+(?:\s*\d{4})?/iu)?.[0]),
  cover: values('loại bìa', book.coverType), language: values('ngôn ngữ', record.language, book.language),
  color: values('màu sắc', record.color), power: values('công suất', record.power),
  variant: [record.variant && typeof record.variant === 'object' ?
   JSON.stringify(Object.fromEntries(Object.entries(record.variant).sort(([a], [b]) => a.localeCompare(b)))) : text(record.variant)].filter(Boolean)
 };
 const isbn = isbn13(record.isbn || book.isbn || specs.find(s => /^(isbn|isbn-13|isbn-10)$/i.test(s.label))?.value);
 const brands = values('thương hiệu', record.brand);
 if (!brands.length) {
  const literal = record.name?.match(/\b(Anker|Ugreen|Baseus)\b|Điện Quang/iu)?.[0];
  if (literal) brands.push(token(literal));
 }
 const models = values('mã model', record.model, record.modelCode,
  ...specs.filter(s => /^(model|mã sản phẩm)$/iu.test(s.label)).map(s => s.value));
 const base = isbn ? ['isbn', isbn] : brands.length === 1 && models.length === 1 ? ['model', brands[0], models[0]] : null;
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
