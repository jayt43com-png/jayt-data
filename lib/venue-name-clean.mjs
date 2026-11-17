// Display name for an OSM place: Vietnamese name when the map has one, the first of several names ("A;B"), no trailing site tag ("X | In Da Nang").
const squash = value => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
const hasVietnameseAccent = value => /[đĐ]|[aeiouy][\u0300\u0301\u0302\u0303\u0306\u0309\u031b\u0323]/iu.test(value.normalize('NFD'));
function candidate(value) {
 const first = squash(value).split(/\s*;\s*/u)[0].split(/\s+\|\s+/u)[0].trim();
 return first.length >= 2 && first.length <= 80 ? first : null;
}
export function cleanVenueName(tags = {}, fallback = '') {
 const name = candidate(tags?.name) || candidate(fallback);
 if (name && hasVietnameseAccent(name)) return name;
 const vietnamese = candidate(tags?.['name:vi']);
 if (vietnamese && /\p{L}/u.test(vietnamese) && !/[<>\u0000-\u001f\u007f\ufffd]|https?:\/\/|www\./iu.test(vietnamese) && (!name || hasVietnameseAccent(vietnamese))) return vietnamese;
 return name;
}
// A place tagged amenity=cafe whose cuisine or name says it is a restaurant belongs on the food shelf, not on the coffee shelf.
const FOOD_CUISINE = /(?:^|;)\s*(?:vietnamese|mi_quang|noodle|pho|bun|seafood|rice|regional|asian|chinese|japanese|korean|pizza|burger|barbecue|grill)\s*(?:;|$)/iu;
const FOOD_NAME = /\b(?:m[ìỳi] qu[ảa]ng|b[úu]n|ph[ởo]|c[ơo]m|l[ẩa]u|nh[àa] h[àa]ng|qu[áa]n [ăa]n|h[ảa]i s[ảa]n)\b/iu;
export function coffeeShelfOk(name, tags = {}) {
 return !FOOD_CUISINE.test(String(tags?.cuisine ?? '')) && !FOOD_NAME.test(String(name ?? ''));
}
