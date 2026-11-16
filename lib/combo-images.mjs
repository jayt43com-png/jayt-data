// Only use snapshot media already accepted by the image gate.
export const comboImage = item => typeof item?.media?.src === 'string' && item.media.src.trim() && !item.media.fallback?.active ? item.media.src : null;
export const comboTitle = title => Array.from(String(title ?? '').trim()).slice(0, 28).join('');
