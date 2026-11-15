import { titleShortGate } from './title-shortener.mjs';

export function cleanTitle(title) {
 if (typeof title !== 'string' || !title.trim()) return null;
 const letters = title.match(/\p{L}/gu) ?? [];
 const upper = letters.length > 0 && letters.every(letter => letter === letter.toLocaleUpperCase('vi'));
 const cleaned = title
  .replace(/(?<![\p{L}\p{N}])(?:hàng\s+nhập\s+khẩu|chính\s+hãng\s+100%|giá\s+sỉ)(?![\p{L}\p{N}])/giu, ' ')
  .split(/\s+/u).filter(Boolean);
 const result = [];
 for (let word of cleaned) {
  if (upper) word = word.replace(/[|\p{Extended_Pictographic}\uFE0F\u200D]/gu, '');
  else if (/[|\p{Extended_Pictographic}\uFE0F\u200D]/u.test(word)) continue;
  if (!word || (result.length && result.at(-1).toLocaleLowerCase('vi') === word.toLocaleLowerCase('vi'))) continue;
  if (upper) word = word.toLocaleLowerCase('vi').replace(/\p{L}/u, char => char.toLocaleUpperCase('vi'));
  if ([...result, word].join(' ').length > (upper ? 80 : 60)) break;
  result.push(word);
 }
 const short = result.join(' ');
 return short && (upper || titleShortGate(title, short)) ? short : null;
}
