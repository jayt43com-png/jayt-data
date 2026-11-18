// Literal extraction only: no generated claims or compatibility wording.
const words = value => typeof value === 'string' ? value.match(/[^\s/]+/gu) ?? [] : [];
const brands = /(?<!\S)(?:Apple|Anker|UGREEN|Baseus|Samsung|Xiaomi|Essager|EarFun|Havit)(?!\S)/giu;
// Bound every model token so a partial match cannot join a different suffix
// onto the first model (18 Pro Max/17 Pro Maxx must never become 18 Pro Maxx).
const suffix = '(?:Pro|Max|Plus|mini|Ultra|FE)';
const model = `\\d{1,2}(?![\\p{L}\\p{N}])(?:\\s+${suffix}(?![\\p{L}\\p{N}]))*(?!\\s+${suffix}[\\p{L}\\p{N}]*)(?=\\s|/|$)`;
const models = new RegExp(`(?<![\\p{L}\\p{N}])(iPhone\\s+${model})(?:\\s*/\\s*(?:iPhone\\s+)?${model})+`, 'giu');

export function titleShortGate(title, short) {
 if (typeof title !== 'string' || typeof short !== 'string' || !short.trim() || short !== short.trim() ||
     short.length > 60 || /[…\p{Cc}\p{Cf}<>]|\.{3}/u.test(short)) return false;
 const original = words(title), selected = words(short);
 let cursor = 0;
 // A closing colon/semicolon/comma of the source word may be dropped from the short title (a pure punctuation trim).
 const norm = value => value.replace(/[:;,]+$/u, '');
 for (const word of selected) {
  while (cursor < original.length && norm(original[cursor]) !== norm(word)) cursor++;
  if (cursor === original.length) return false;
  cursor++;
 }
 return selected.length > 0;
}

export function shortenTitle(title) {
 if (typeof title !== 'string' || !title.trim()) return undefined;
 const seen = new Set();
 const compact = title.replace(models, '$1').replace(brands, brand => {
  const key = brand.toLowerCase();
  if (seen.has(key)) return '';
  seen.add(key);
  return brand;
 });
 const selected = [];
 for (const word of compact.trim().split(/\s+/u)) {
  if ([...selected, word].join(' ').length > 60) break;
  selected.push(word);
 }
 const short = selected.join(' ');
 return titleShortGate(title, short) ? short : undefined;
}

export function titleShortenerGate(snapshot) {
 return (snapshot?.shelves ?? []).every(shelf => shelf.items.every(item =>
  item.title_short === undefined || titleShortGate(item.title, item.title_short)));
}
