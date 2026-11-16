export function bookAuthorLine(book = {}) {
  if (!book || typeof book !== 'object') return null;
  const text = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  const author = text(book.author);
  const publisher = text(book.publisher);
  if (!author && !publisher) return null;
  const pages = Number.isSafeInteger(book.pageCount) && book.pageCount > 0 ? `${book.pageCount} trang` : '';
  const line = [author, publisher, pages, text(book.coverType)].filter(Boolean).join(' · ');
  if (line.length <= 90) return line;
  const prefix = line.slice(0, 90);
  const boundary = /\s/.test(line[90]) ? 90 : prefix.search(/\s+\S*$/);
  return boundary < 0 ? null : prefix.slice(0, boundary).replace(/\s*·\s*$/, '').trimEnd() || null;
}
