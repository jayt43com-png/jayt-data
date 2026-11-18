// Exact category names only; literature is too broad to infer a reading need.
const NEED_BY_CATEGORY = new Map([
  ['tài chính cá nhân', 'Tài chính cá nhân'],
  ['kỹ năng', 'Kỹ năng'],
  ['sách học ngoại ngữ', 'Kỹ năng'],
  ['sống chậm', 'Sống chậm'],
  ['kinh doanh nhỏ', 'Kinh doanh nhỏ'],
  ['sách cho bé', 'Sách cho bé'],
  ['sách thiếu nhi', 'Sách cho bé'],
  ['nuôi dạy con', 'Sách cho bé'],
]);

// Only '>' separates breadcrumb segments. Match a complete normalized segment,
// preferring the deepest known category; unknown children retain a known parent.
// Missing input or a path with no explicit rule returns null, without guessing.
export function bookNeedFromBreadcrumb(category) {
  if (typeof category !== 'string') return null;
  const segments = category.split('>');
  for (let i = segments.length - 1; i >= 0; i--) {
    const need = NEED_BY_CATEGORY.get(segments[i].trim().normalize('NFC').toLocaleLowerCase('vi'));
    if (need) return need;
  }
  return null;
}
