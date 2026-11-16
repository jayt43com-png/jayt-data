import {titleShortGate} from './title-shortener.mjs';

// Event names from portals are sentences ("... tai Bao tang ... co so 2"). The short title is a literal prefix of the
// words of the real title (titleShortGate enforces it), cut where the sentence naturally continues with a place or a date.
const CUT_BEFORE = new Set(['–', '-', '—', 'tại', 'nhân', 'do', 'từ', 'với', 'và', 'khai']);
const NEVER_END = new Set(['và', 'tại', 'của', 'cho', 'năm', 'các', 'về', 'nhân', 'do', 'từ', 'với', 'khai', 'ngày', 'tuần', 'chương', 'trình', 'the', 'of']);
const MIN = 16, SOFT = 52, HARD = 44;
const bare = word => word.toLocaleLowerCase('vi').replace(/[“”"':,.]+$/u, '');

export function shortenEventTitle(title) {
 if (typeof title !== 'string') return undefined;
 const words = title.trim().split(/\s+/u).filter(Boolean);
 if (!words.length || title.trim().length <= 44) return undefined;
 let cut = -1, length = 0;
 for (let i = 0; i < words.length; i++) {
  if (i > 0 && CUT_BEFORE.has(bare(words[i])) && length >= MIN && length <= SOFT) { cut = i; break; }
  length += (i ? 1 : 0) + words[i].length;
  // A word that ends with a colon closes the headline: everything after it is the explanation.
  if (/:$/u.test(words[i]) && length - 1 >= MIN && length - 1 <= SOFT) { cut = i + 1; break; }
  if (length > SOFT) break;
 }
 if (cut < 0) {
  length = 0;
  for (let i = 0; i < words.length; i++) {
   const next = length + (i ? 1 : 0) + words[i].length;
   if (next > HARD) break;
   length = next; cut = i + 1;
  }
 }
 if (cut < 1) return undefined;
 let selected = words.slice(0, cut);
 while (selected.length > 1 && (NEVER_END.has(bare(selected.at(-1))) || /^[–—-]$/u.test(selected.at(-1)))) selected = selected.slice(0, -1);
 const short = selected.join(' ').replace(/[:;,]+$/u, '');
 if ((short.match(/“/gu) ?? []).length !== (short.match(/”/gu) ?? []).length) return undefined;
 return short.length >= MIN && short.length < title.trim().length && titleShortGate(title, short) ? short : undefined;
}
