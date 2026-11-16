const text = value => typeof value === 'string' ? value.trim() : '';

export function venueAddress(tags = {}, reverse = {}) {
  tags = tags && typeof tags === 'object' ? tags : {};
  reverse = reverse && typeof reverse === 'object' ? reverse : {};
  const address = reverse.address && typeof reverse.address === 'object' ? reverse.address : reverse;
  const road = text(tags['addr:street']) || text(address.road);
  if (!road) return null;

  const number = text(tags['addr:housenumber']);
  const parts = [number ? `Số ${number} ${road}` : road];
  const seen = new Set([road.toLocaleLowerCase('vi')]);
  for (const value of [
    text(tags['addr:suburb']) || text(address.suburb),
    text(tags['addr:district']) || text(address.city_district),
    text(tags['addr:city']) || text(address.city)
  ]) {
    const key = value.toLocaleLowerCase('vi');
    if (value && !seen.has(key)) {
      parts.push(value);
      seen.add(key);
    }
  }
  return parts.join(', ');
}
