import {shortenTitle, titleShortGate} from './title-shortener.mjs';

export const MAX_TITLE_SHORT_LENGTH = 60;
export const DEFAULT_HERO_MAX_LENGTH = 48;
export const DEFAULT_CARD_MAX_LENGTH = 52;
export const DEFAULT_LEADING_COUNT = 8;

const UNSAFE = /[<>…\p{Cc}\p{Cf}]|\.{3}|https?:\/\/|javascript:|data:/iu;
const LEADING_TAG = /^(?:(?:\[[^\]\r\n]{1,40}\]|【[^】\r\n]{1,40}】)\s+)+/u;
const SEP_TOKEN = /^[-–—|]$/u;
const TRAILING_PUNCT = /[:;,]+$/u;
const OPENERS = new Set(['(', '[', '“', '【']);
const CLOSERS = new Set([')', ']', '”', '】']);
const PAIRS = [['(', ')'], ['[', ']'], ['“', '”'], ['【', '】']];
const DANGLING = new Set([
 'và', 'với', 'cho', 'của', 'tại', 'bằng', 'có', 'để', 'từ', 'kèm', 'dùng',
 'về', 'trong', 'trên', 'theo', 'hoặc', 'là', 'các', 'những',
 'the', 'of', 'for', 'with', 'and', 'in', 'on', 'to', 'by'
]);

const bare = word => word.toLocaleLowerCase('vi').replace(/[“”"':;,.]+$/u, '');

function hasUnclosedOpener(tokens) {
 const text = tokens.join(' ');
 for (const [open, close] of PAIRS) {
  let depth = 0;
  for (const ch of text) {
   if (ch === open) depth += 1;
   else if (ch === close && depth > 0) depth -= 1;
  }
  if (depth > 0) return true;
 }
 return false;
}

/**
 * Build a literal, gate-verified `title_short` from a source product title
 * for the hero card and the leading deal cards. Never invents or reorders words.
 */
export function buildTitleShort(
 title,
 {maxLength = DEFAULT_CARD_MAX_LENGTH, minLength = 12} = {}
) {
 if (typeof title !== 'string') return undefined;
 const trimmed = title.trim();
 if (!trimmed || UNSAFE.test(trimmed)) return undefined;
 const limit = Math.min(
  MAX_TITLE_SHORT_LENGTH,
  Number.isSafeInteger(maxLength) && maxLength > 0 ? maxLength : DEFAULT_CARD_MAX_LENGTH
 );
 const floor = Number.isSafeInteger(minLength) && minLength > 0 ? Math.min(minLength, limit) : 12;

 const withoutTag = trimmed.replace(LEADING_TAG, '').trim();
 const base = withoutTag || trimmed;
 const compacted = shortenTitle(base);
 if (!compacted) return undefined;

 if (compacted.length <= limit) {
  return !UNSAFE.test(compacted) && titleShortGate(title, compacted) ? compacted : undefined;
 }

 const tokens = compacted.split(/\s+/u).filter(Boolean);
 let hardCut = 0;
 let accLen = 0;
 for (let i = 0; i < tokens.length; i++) {
  const nextLen = accLen + (i ? 1 : 0) + tokens[i].length;
  if (nextLen > limit) break;
  accLen = nextLen;
  hardCut = i + 1;
 }
 if (hardCut < 1) return undefined;

 let depth = 0;
 let naturalCut = -1;
 let length = 0;
 for (let i = 0; i < hardCut; i++) {
  const token = tokens[i];
  if (i > 0 && depth === 0 && SEP_TOKEN.test(token) && length >= floor) {
   naturalCut = i;
   break;
  }
  for (const ch of token) {
   if (OPENERS.has(ch)) depth += 1;
   else if (CLOSERS.has(ch) && depth > 0) depth -= 1;
  }
  length += (i ? 1 : 0) + token.length;
  if (depth === 0 && TRAILING_PUNCT.test(token)) {
   const trimmedLen = length - (token.length - token.replace(TRAILING_PUNCT, '').length);
   if (trimmedLen >= floor && trimmedLen <= limit) {
    naturalCut = i + 1;
    break;
   }
  }
 }

 const selected = tokens.slice(0, naturalCut > 0 ? naturalCut : hardCut);
 while (selected.length > 1 && hasUnclosedOpener(selected)) selected.pop();
 while (
  selected.length > 1 &&
  (SEP_TOKEN.test(selected.at(-1)) || DANGLING.has(bare(selected.at(-1))))
 ) {
  selected.pop();
 }

 const short = selected.join(' ').replace(TRAILING_PUNCT, '').trim();
 if (!short || short.length > limit || UNSAFE.test(short)) return undefined;
 return titleShortGate(title, short) ? short : undefined;
}

/**
 * Attach `title_short` to the hero card (index 0) and the first `count` cards.
 * Returns new card objects without mutating the input array or items.
 */
export function applyLeadingTitleShort(
 items,
 {
  count = DEFAULT_LEADING_COUNT,
  heroMaxLength = DEFAULT_HERO_MAX_LENGTH,
  cardMaxLength = DEFAULT_CARD_MAX_LENGTH,
  minLength = 12
 } = {}
) {
 if (!Number.isInteger(count) || count < 0) {
  throw new RangeError('count must be a nonnegative integer');
 }
 if (!Array.isArray(items)) return {items: [], applied: 0, skipped: 0};

 const limit = Math.min(count, items.length);
 let applied = 0;
 let skipped = 0;
 const result = items.map((item, index) => {
  if (index >= limit) return item;
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
   skipped += 1;
   return item;
  }
  const maxLength = index === 0 ? heroMaxLength : cardMaxLength;
  const short = buildTitleShort(item.title, {maxLength, minLength});
  const next = {...item};
  if (short !== undefined) {
   next.title_short = short;
   applied += 1;
  } else {
   delete next.title_short;
   skipped += 1;
  }
  return next;
 });

 return {items: result, applied, skipped};
}
