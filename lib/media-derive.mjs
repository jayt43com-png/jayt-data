const layouts = {
 product: {ratio: '1:1', width: 480, height: 480, fit: 'contain', padding: .08, background: '#FFFFFF'},
 venue: {ratio: '3:2', width: 720, height: 480, fit: 'cover', padding: 0},
 poster: {ratio: '2:3', width: 360, height: 540, fit: 'cover', padding: 0},
 logo: {ratio: '3:1', width: 96, height: 32, fit: 'contain', padding: 0}
};
const aliases = {restaurant: 'venue', cafe: 'venue', cover: 'poster', movie: 'poster', book: 'poster'};
const gridSizes = '(max-width: 639px) calc((100vw - 48px) / 2), (max-width: 1023px) calc((100vw - 64px) / 3), 240px';
const venueSizes = '(max-width: 639px) calc(100vw - 32px), (max-width: 1023px) calc((100vw - 48px) / 2), 360px';
const text = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const unit = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

function assetUrl(value, extension) {
 if (typeof value !== 'string' || !value || /[\s,<>'"\\]/u.test(value)) return null;
 try {
  const local = value.startsWith('/') && !value.startsWith('//');
  if (!local && !value.startsWith('https://')) return null;
  const url = new URL(value, 'https://jayt.invalid');
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.port || url.hash ||
      !(extension === null || url.pathname.toLowerCase().endsWith(extension))) return null;
  return value;
 } catch { return null; }
}

// 04/12 TĐH: ảnh nguồn sàn ở máy chủ phụ được đổi về máy chủ chính cùng tệp (đã so mã băm), nằm trong CSP và danh sách ảnh của giao diện.
// Thiếu bước này, dữ liệu sống mang 136 ảnh cf.shopee.vn và giao diện loại cả kệ Shopee (khách thấy 0 deal Shopee).
export function canonFeedImage(value) {
 if (typeof value !== 'string' || !value.startsWith('https://')) return value;
 try {
  const u = new URL(value);
  if (u.hostname === 'cf.shopee.vn') { const m = /^\/file\/([A-Za-z0-9_-]+)$/.exec(u.pathname); return m ? `https://down-vn.img.susercontent.com/file/${m[1]}` : value; }
  if (/^vn-live-\d+\.slatic\.net$/.test(u.hostname) && /^\/p\/[A-Za-z0-9_.-]+$/.test(u.pathname)) return `https://lzd-img-global.slatic.net/g${u.pathname}`;
  return value;
 } catch { return value; }
}

/**
 * Pure presentation derivation for an already approved IMAGE_REGISTRY record.
 * Caller owns registry membership, host/rights/age/quality and duplicate gates.
 * item.image = {aiGenerated:false, derivatives:{'1x':url, '2x':url},
 *               focal:{x:0..1,y:0..1}, placeholderColor:'#rrggbb'}.
 * Derivatives must already implement fit/padding below at width/height and 2x.
 * This function neither encodes pixels nor invents CDN URLs. Missing WebP pairs
 * use the fallback; logos use image.url (SVG) without raster conversion.
 * build-snapshot supplies gated registry records and publishes item.media.
 */
export function deriveMedia(item = {}) {
 const inputKind = text(item?.kind ?? item?.type) || 'product';
 const kind = Object.hasOwn(aliases, inputKind) ? aliases[inputKind] : inputKind;
 const layout = Object.hasOwn(layouts, kind) ? layouts[kind] : layouts.product;
 const isPoster = kind === 'poster', isLogo = kind === 'logo', isVenue = kind === 'venue';
 const title = text(item?.title) || text(item?.name) || text(item?.platform) || 'JT';
 const image = item?.image;
 const background = isPoster ? '#6E5AA6' : '#F5F5F7';
 const fallback = {
  type: isPoster || isLogo ? 'text' : 'initial',
  text: isPoster ? title : isLogo ? text(item?.platform) || title : Array.from(title)[0].toLocaleUpperCase('vi'),
  background, color: isPoster ? '#FFFFFF' : '#1D1D1F',
  platform: text(item?.platform) || 'JayT', excludeFromImageRow: isVenue
 };
 let srcset = '', src = null;
 if (image && typeof image === 'object' && image.aiGenerated === false) {
  if (isLogo) src = assetUrl(image.url, '.svg');
  else {
   const one = assetUrl(image.derivatives?.['1x'], '.webp');
   const two = assetUrl(image.derivatives?.['2x'], '.webp');
   if (one && two && one !== two) { src = one; srcset = `${one} 1x, ${two} 2x`; }
   // 14/11: an official-feed picture (QD-05, harvester record) is served from its own CDN: one URL, no derivative pair.
   else if ((kind === 'product' || kind === 'poster') && image.feedUrl) src = assetUrl(canonFeedImage(image.feedUrl), null); // poster = book covers
  }
 }
 const focal = isVenue && unit(image?.focal?.x) && unit(image?.focal?.y)
  ? {x: image.focal.x, y: image.focal.y} : {x: .5, y: .5};
 const placeholderColor = src && /^#[0-9a-f]{6}$/i.test(image?.placeholderColor ?? '')
  ? image.placeholderColor : src && kind === 'product' ? '#FFFFFF' : background;
 return {...layout, src, srcset, sizes: isLogo ? '96px' : isVenue ? venueSizes : gridSizes,
  placeholderColor, focal, fallback: {...fallback, active: src === null}};
}
