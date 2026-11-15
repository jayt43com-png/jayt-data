const ATTRIBUTION = '© OpenStreetMap contributors (ODbL)';

function categoryOf(tags) {
  if (tags.amenity === 'cafe') return 'cafe';
  if (['restaurant', 'fast_food', 'food_court'].includes(tags.amenity)) return 'food';
  if (tags.amenity === 'cinema') return 'cinema';
  if (tags.shop === 'books') return 'bookstore';
  return null;
}

export function normalizeOsmElements(overpassJson) {
  if (!Array.isArray(overpassJson?.elements)) return [];
  return overpassJson.elements.flatMap((element) => {
    if (!element || !['node', 'way'].includes(element.type) || !Number.isSafeInteger(element.id) || element.id <= 0) return [];
    const tags = element.tags || {};
    const category = categoryOf(tags);
    const name = typeof tags.name === 'string' ? tags.name.trim() : '';
    const point = element.type === 'way' ? element.center : element;
    const lat = point?.lat;
    const lon = point?.lon;
    if (!category || !name || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return [];
    const address = ['addr:housenumber', 'addr:street', 'addr:suburb', 'addr:city']
      .map((key) => tags[key]).filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim()).join(', ');
    return [{ osm_id: `${element.type}/${element.id}`, category, name, lat, lon,
      opening_hours: typeof tags.opening_hours === 'string' ? tags.opening_hours.trim() || null : null,
      address: address || null, attribution: ATTRIBUTION }];
  });
}
