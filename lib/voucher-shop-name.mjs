export function voucherShopName(title) {
  if (typeof title !== 'string' || !title.startsWith('[')) return null;

  let depth = 0;
  let end = -1;
  for (let i = 0; i < title.length; i++) {
    if (title[i] === '[') depth++;
    if (title[i] === ']' && --depth === 0) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const name = title.slice(1, end).replace(/\s+/gu, ' ').trim();
  if (!name) return null;
  if (name.length <= 40) return name;
  const prefix = name.slice(0, 40);
  const cut = name[40] === ' ' ? 40 : prefix.lastIndexOf(' ');
  return cut > 0 ? prefix.slice(0, cut).trimEnd() : null;
}
