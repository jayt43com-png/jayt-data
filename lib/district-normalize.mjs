const DISTRICTS = [
  'Hải Châu', 'Thanh Khê', 'Sơn Trà', 'Ngũ Hành Sơn',
  'Liên Chiểu', 'Cẩm Lệ', 'Hòa Vang', 'Hoàng Sa',
];

function key(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

const names = new Map(DISTRICTS.map((name) => [key(name), name]));

export function normalizeDistrict(text) {
  if (typeof text !== 'string') return null;
  const normalized = key(text.trim()).replace(/^(?:quan|huyen)\s+|^q\.\s*/, '').trim();
  return names.get(normalized) ?? null;
}
