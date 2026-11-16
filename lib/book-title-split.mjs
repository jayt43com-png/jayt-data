export function bookTitleSplit(title) {
  if (typeof title !== 'string' || !title.trim()) return null;
  const original = title.trim();
  const withoutPrefix = original.replace(/^(?:Sách|Sach)\s+/i, '').trim();
  const text = withoutPrefix || original;
  const separator = /\s+[-:]\s+/.exec(text);
  if (!separator) return { main: text, sub: null };
  const main = text.slice(0, separator.index).trim();
  const sub = text.slice(separator.index + separator[0].length).trim();
  return main && sub ? { main, sub } : { main: text, sub: null };
}
