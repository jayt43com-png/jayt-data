// I9 copy gate + restoration for the Voucher and Da Nang blocks (V2-10804).
// Restores lost diacritics ONLY from a verified table (entries with an https source). A Vietnamese string without diacritics that has no verified entry is REPORTED, never "fixed" by guessing.
// Pure functions: the snapshot passed in is never mutated; applyFixes returns a copy plus a report.
const BLOCKS = /^(danang-|vouchers-)/;
const TEXT_KEYS = ['title', 'title_short', 'reason', 'terms', 'basket_hint', 'scopeLabel', 'expiry_label', 'saving_label', 'author_line', 'open_label', 'address', 'name_vi'];
const MOJIBAKE = /[\u00C2\u00C3\u00C4\u00C5\u00E2][\u0080-\u00BF\u2018-\u2122]|\uFFFD|\u00EF\u00BF\u00BD/;
const HAS_DIACRITIC = /[À-ỹ]/u;
const fold = text => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const words = text => text.toLowerCase().match(/[a-z]+/g) ?? [];
const https = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; } };

export function normalizeFixes(config = {}) {
 const entries = (config.entries ?? []).filter(entry => typeof entry?.raw === 'string' && typeof entry?.fixed === 'string' && entry.raw.trim() && entry.fixed.trim() && https(entry.source_url) && fold(entry.fixed) === fold(entry.raw));
 return {
  entries: entries.map(entry => ({raw: entry.raw, fixed: entry.fixed, source_url: entry.source_url})),
  pending: config.pending_verification ?? [],
  forbidden: (config.forbidden ?? []).map(word => word.toLowerCase()),
  english: new Set((config.english_proper_names ?? []).map(name => name.toLowerCase())),
  syllables: new Set((config.vi_ascii_syllables ?? []).map(word => word.toLowerCase()))
 };
}

// Replace each verified raw phrase (case-insensitive, whole words) by its accented form.
export function cleanPhrase(text, fixes) {
 if (typeof text !== 'string') return {text, applied: []};
 let out = text; const applied = [];
 for (const entry of fixes.entries) {
  const pattern = new RegExp('(?<![\\p{L}\\p{N}])' + entry.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'giu');
  if (pattern.test(out)) { out = out.replace(pattern, entry.fixed); applied.push(entry.raw); }
 }
 return {text: out, applied};
}

// Violations of one string after cleaning: FORBIDDEN_WORD, MOJIBAKE, NO_DIACRITIC_VI (Vietnamese words with no accents and no verified fix).
export function violationsOf(text, fixes) {
 if (typeof text !== 'string' || !text.trim()) return [];
 const lower = text.toLowerCase(), found = [];
 for (const word of fixes.forbidden) if (lower.includes(word)) found.push('FORBIDDEN_WORD:' + word);
 if (MOJIBAKE.test(text)) found.push('MOJIBAKE');
 if (!HAS_DIACRITIC.test(text) && ![...fixes.english].some(name => lower.includes(name))) {
  const tokens = words(text), vietnamese = tokens.filter(token => fixes.syllables.has(token));
  if (tokens.length >= 2 && vietnamese.length >= 2) found.push('NO_DIACRITIC_VI');
 }
 return found;
}

function* strings(item, path) {
 for (const key of TEXT_KEYS) if (typeof item?.[key] === 'string') yield [path + '.' + key, key, item[key]];
 if (typeof item?.source?.label === 'string') yield [path + '.source.label', 'source.label', item.source.label];
}

// Scan the Da Nang and voucher blocks (shelves + voucherHub segments), apply verified fixes to a COPY, report what is left.
export function applyFixes(snapshot, config) {
 const fixes = normalizeFixes(config), copy = structuredClone(snapshot ?? {});
 const report = {fixed: [], violations: [], strings_checked: 0};
 const visit = (item, path) => {
  for (const [where, key, value] of strings(item, path)) {
   report.strings_checked++;
   const {text, applied} = cleanPhrase(value, fixes);
   if (applied.length) {
    if (key === 'source.label') item.source.label = text; else item[key] = text;
    report.fixed.push({path: where, from: value, to: text, rules: applied});
   }
   for (const code of violationsOf(text, fixes)) report.violations.push({path: where, code, text});
  }
 };
 for (const [index, shelf] of (copy.shelves ?? []).entries()) {
  if (!BLOCKS.test(String(shelf?.id))) continue;
  for (const [i, item] of (shelf.items ?? []).entries()) visit(item, `shelves[${index}:${shelf.id}].items[${i}]`);
 }
 for (const [segment, list] of Object.entries(copy.voucherHub?.segments ?? {})) for (const [i, item] of list.entries()) visit(item, `voucherHub.${segment}[${i}]`);
 return {snapshot: copy, report: {...report, fixed_count: report.fixed.length, violation_count: report.violations.length, pending: fixes.pending.map(entry => entry.raw)}};
}
