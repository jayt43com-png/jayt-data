const text = value => typeof value === 'string' ? value : typeof value?.value === 'string' ? value.value : '';

function cleanArtist(value) {
  return text(value).replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    if (entity[0] !== '#') return named[entity.toLowerCase()] ?? match;
    const number = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff) ? String.fromCodePoint(number) : '';
  }).replace(/\s+/g, ' ').trim();
}

export function filterCommonsImages(imageinfoList) {
  if (!Array.isArray(imageinfoList)) return [];
  return imageinfoList.flatMap(info => {
    if (!info || typeof info !== 'object') return [];
    const metadata = info.extmetadata ?? {};
    const license = text(metadata.LicenseShortName).trim();
    const categories = [text(metadata.Categories), ...(Array.isArray(info.categories) ? info.categories.map(c => typeof c === 'string' ? c : c?.title ?? '') : [])].join('|');
    if (!/^(?:CC0(?:\s+1\.0)?|Public Domain|CC BY(?:-SA)?(?:\s+\d+(?:\.\d+)?)?)$/i.test(license) || /ai[\s_-]*generated/i.test(categories)) return [];
    const image_url = typeof info.url === 'string' ? info.url.trim() : '';
    const source_url = typeof info.descriptionurl === 'string' ? info.descriptionurl.trim() : '';
    const artist_clean = cleanArtist(metadata.Artist);
    if (!image_url || !source_url || !artist_clean) return [];
    return [{ image_url, license, artist_clean, source_url }];
  });
}
