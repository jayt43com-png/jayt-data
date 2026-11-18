// Thứ tự trong bảng là thứ tự ưu tiên khi tiêu đề khớp nhiều loại.
const CATEGORIES = [
  ['Lễ hội', ['lễ hội']],
  ['Triển lãm', ['triển lãm']],
  ['Ẩm thực', ['ẩm thực']],
  ['Âm nhạc', ['âm nhạc', 'hòa nhạc']],
  ['Thể thao', ['thể thao']],
  ['Văn hóa', ['văn hóa']],
];

export function eventCategoryLabel(title) {
  if (typeof title !== 'string') return null;
  const normalized = title.normalize('NFC').toLocaleLowerCase('vi');
  for (const [label, keywords] of CATEGORIES) {
    for (const keyword of keywords) {
      const pattern = new RegExp(`(?:^|[^\\p{L}\\p{M}\\p{N}])${keyword}(?=$|[^\\p{L}\\p{M}\\p{N}])`, 'u');
      if (pattern.test(normalized)) return label;
    }
  }
  return null;
}
