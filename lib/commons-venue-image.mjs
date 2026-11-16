function fileTitle(value, fromP18 = false) {
  if (typeof value !== 'string') return null;
  const title = value.trim();
  const file = fromP18 && !/^File:/i.test(title) ? `File:${title}` : title;
  if (!/^File:[^\\/:<>\[\]{}|?#\x00-\x1f]+\.(?:jpe?g|png|webp|tiff?|gif|svg)$/i.test(file)) return null;
  if (!file.slice(5).replace(/\.[^.]+$/, '').trim()) return null;
  if (!file.slice(5).trim() || /(?:^|[\s_.-])(?:ai[\s_-]*generated)(?:[\s_.-]|$)/i.test(file.slice(5))) return null;
  return file;
}

export function commonsFileFromOsm(tags, wikidataEntity) {
  const tagged = fileTitle(tags?.wikimedia_commons);
  if (tagged) return { file: tagged, source: 'osm-tag' };
  const claims = wikidataEntity?.claims?.P18;
  if (!Array.isArray(claims)) return null;
  const eligible = claims.filter(claim => claim?.rank !== 'deprecated');
  for (const claim of [...eligible.filter(c => c?.rank === 'preferred'), ...eligible.filter(c => c?.rank !== 'preferred')]) {
    if (claim?.mainsnak?.snaktype !== 'value' || claim.mainsnak.datavalue?.type !== 'string') continue;
    const file = fileTitle(claim.mainsnak.datavalue.value, true);
    if (file) return { file, source: 'wikidata-p18' };
  }
  return null;
}
