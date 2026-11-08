// GIẢ ĐỊNH: contract fixtures, not captured live prices. Never publish this bundle.
export const now = Date.parse('2026-11-08T09:00:00Z');
export const fact = {name: 'Cà phê sữa (mẫu)', price: 35000, currency: 'VND', unit: 'ly',
 valid_from: '2026-11-01T00:00:00+07:00', valid_until: '2026-11-30T23:59:59+07:00'};
export function sample(body = {items: [fact]}) {
 return {fixtureOnly: true, sources: [{id: 'cgv-vincom-dn-fixture', name: 'CGV Vincom Đà Nẵng (mẫu)',
  kind: 'cinema', source_url: 'https://www.cgv.vn/default/newsoffer/u22-vn/',
  snapshot: {status: 200, observed_at: new Date(now).toISOString(), body}}]};
}
