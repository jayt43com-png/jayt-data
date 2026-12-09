import {
  isAllowedPlatformUrl,
  looksLikeJsShell,
  parseVietnamDateTime,
  sanitizeText,
} from './live-schedule-common.mjs';

const NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
});

export function decodeHtmlEntities(str) {
  if (typeof str !== 'string' || !str) return '';
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    const mapped = NAMED_ENTITIES[entity.toLowerCase()];
    return mapped !== undefined ? mapped : full;
  });
}

export function stripHtmlToText(html) {
  if (typeof html !== 'string' || !html) return '';
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function extractBalancedJson(text, startIndex, maxChars = 500_000) {
  if (typeof text !== 'string' || startIndex < 0 || startIndex >= text.length) return null;
  const openChar = text[startIndex];
  const closeChar = openChar === '{' ? '}' : openChar === '[' ? ']' : null;
  if (!closeChar) return null;

  const limit = Math.min(text.length, startIndex + maxChars);
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < limit; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(startIndex, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function walkBounded(root, visitor, { maxDepth = 10, maxNodes = 4000 } = {}) {
  let visited = 0;
  function step(node, depth) {
    if (!node || typeof node !== 'object' || depth > maxDepth || visited >= maxNodes) return;
    visited++;
    if (Array.isArray(node)) {
      for (const child of node) {
        step(child, depth + 1);
        if (visited >= maxNodes) return;
      }
      return;
    }
    visitor(node);
    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') {
        step(val, depth + 1);
        if (visited >= maxNodes) return;
      }
    }
  }
  step(root, 0);
}

function extractJsonLdBlocks(html) {
  const blocks = [];
  const rx = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(rx)) {
    const raw = (m[1] || '').trim();
    if (!raw) continue;
    try {
      blocks.push(JSON.parse(raw));
    } catch {
      // Bỏ qua khối JSON-LD lỗi cú pháp
    }
  }
  return blocks;
}

function hasEventType(obj) {
  const t = obj?.['@type'];
  const types = Array.isArray(t) ? t : typeof t === 'string' ? [t] : [];
  return types.some((name) => /^(BroadcastEvent|SaleEvent|Event|LiveBlogPosting)$/i.test(String(name)));
}

export function parseLazMallHtml(html, source = {}, options = {}) {
  if (typeof html !== 'string' || !html.trim()) {
    return { candidates: [], jsOnly: false };
  }

  const candidates = [];
  const sourceId = source.id || 'lazmall-html';
  const officialScope = Boolean(source.officialScope);

  for (const block of extractJsonLdBlocks(html)) {
    walkBounded(block, (obj) => {
      if (!hasEventType(obj) && obj.isLiveBroadcast !== true) return;
      const roomUrl =
        (typeof obj.url === 'string' && obj.url) ||
        (typeof obj.contentUrl === 'string' && obj.contentUrl) ||
        (typeof obj.location?.url === 'string' && obj.location.url) ||
        '';
      if (!isAllowedPlatformUrl(roomUrl, 'lazada')) return;

      const brand =
        (typeof obj.organizer?.name === 'string' && obj.organizer.name) ||
        (typeof obj.performer?.name === 'string' && obj.performer.name) ||
        (typeof obj.brand?.name === 'string' && obj.brand.name) ||
        (typeof obj.brand === 'string' && obj.brand) ||
        '';
      const startsAt = obj.startDate || obj.publishedDate || null;
      const expiresAt = obj.endDate || null;
      const isLive = Boolean(obj.isLiveBroadcast);

      candidates.push({
        platform: 'lazada',
        sessionId: obj.identifier || obj.sessionId || null,
        brand: sanitizeText(brand, 100),
        shopName: sanitizeText(brand, 100),
        shopId: obj.organizer?.identifier || obj.shopId || null,
        title: sanitizeText(obj.name || obj.headline || '', 140),
        startsAt,
        expiresAt,
        roomUrl,
        linkKind: isLive || /lazlive|\/live/i.test(roomUrl) ? 'room' : 'shop',
        liveVerified: isLive,
        reminderCount: obj.reminderCount ?? null,
        viewerCount: obj.viewerCount ?? null,
        officialDeclared: officialScope || /lazmall|official|flagship/i.test(`${brand} ${obj.organizer?.url || ''}`),
        trustOfficialDeclared: officialScope,
        sourceId,
      });
    });
  }

  const embedMarkers = [
    /window\.__INIT_DATA__\s*=\s*/g,
    /window\.pageData\s*=\s*/g,
    /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>\s*/gi,
  ];
  for (const marker of embedMarkers) {
    for (const m of html.matchAll(marker)) {
      const startIdx = (m.index ?? 0) + m[0].length;
      const parsed = extractBalancedJson(html, startIdx);
      if (!parsed) continue;
      walkBounded(parsed, (obj) => {
        const roomUrl =
          (typeof obj.liveUrl === 'string' && obj.liveUrl) ||
          (typeof obj.roomUrl === 'string' && obj.roomUrl) ||
          (typeof obj.jumpUrl === 'string' && obj.jumpUrl) ||
          (typeof obj.url === 'string' && obj.url) ||
          '';
        if (!isAllowedPlatformUrl(roomUrl, 'lazada')) return;
        const hasLiveSignal =
          obj.liveId !== undefined ||
          obj.sessionId !== undefined ||
          obj.isLive !== undefined ||
          obj.liveStatus !== undefined ||
          obj.scheduleTime !== undefined ||
          obj.startTime !== undefined;
        if (!hasLiveSignal) return;

        const brand = obj.shopName || obj.brandName || obj.brand || obj.sellerName || '';
        const isLive =
          obj.isLive === true || String(obj.liveStatus || obj.status || '').toLowerCase() === 'live';

        candidates.push({
          platform: 'lazada',
          sessionId: obj.liveId || obj.sessionId || null,
          brand: sanitizeText(String(brand || ''), 100),
          shopName: sanitizeText(String(obj.shopName || brand || ''), 100),
          shopId: obj.shopId || obj.sellerId || null,
          title: sanitizeText(String(obj.title || obj.liveTitle || obj.name || ''), 140),
          startsAt: obj.startTime ?? obj.scheduleTime ?? obj.startsAt ?? null,
          expiresAt: obj.endTime ?? obj.expiresAt ?? null,
          roomUrl,
          linkKind: isLive || /lazlive|\/live/i.test(roomUrl) ? 'room' : 'shop',
          liveVerified: isLive,
          reminderCount: obj.reminderCount ?? obj.subscribeCount ?? null,
          viewerCount: obj.viewerCount ?? obj.pv ?? null,
          officialDeclared: Boolean(officialScope || obj.isLazMall || obj.lazmall || obj.isOfficial),
          trustOfficialDeclared: officialScope || Boolean(obj.isLazMall || obj.lazmall),
          sourceId,
        });
      });
    }
  }

  return {
    candidates,
    jsOnly: candidates.length === 0 && looksLikeJsShell(html),
  };
}

export function parseTikTokPublicHtml(html, source = {}, options = {}) {
  if (typeof html !== 'string' || !html.trim()) {
    return { candidates: [], jsOnly: false };
  }

  const candidates = [];
  const sourceId = source.id || 'tiktok-public-html';
  const trustOfficialDeclared = Boolean(source.trustOfficialDeclared);

  for (const block of extractJsonLdBlocks(html)) {
    walkBounded(block, (obj) => {
      const pubLive = Boolean(obj.isLiveBroadcast || obj.publication?.isLiveBroadcast);
      if (!hasEventType(obj) && !pubLive) return;
      const roomUrl =
        (typeof obj.url === 'string' && obj.url) ||
        (typeof obj.embedUrl === 'string' && obj.embedUrl) ||
        '';
      if (!isAllowedPlatformUrl(roomUrl, 'tiktok')) return;

      const brand =
        (typeof obj.author?.name === 'string' && obj.author.name) ||
        (typeof obj.organizer?.name === 'string' && obj.organizer.name) ||
        '';

      candidates.push({
        platform: 'tiktok',
        sessionId: obj.identifier || null,
        brand: sanitizeText(brand, 100),
        shopName: sanitizeText(brand, 100),
        shopId: obj.author?.identifier || null,
        title: sanitizeText(obj.name || obj.headline || '', 140),
        startsAt: obj.startDate || obj.publication?.startDate || null,
        expiresAt: obj.endDate || obj.publication?.endDate || null,
        roomUrl,
        linkKind: pubLive || /\/live\b/i.test(roomUrl) ? 'room' : 'shop',
        liveVerified: pubLive,
        reminderCount: null,
        viewerCount: null,
        officialDeclared: Boolean(obj.officialBrand),
        trustOfficialDeclared,
        sourceId,
      });
    });
  }

  const stateRegexes = [
    /<script[^>]*id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/gi,
    /<script[^>]*id=["']SIGI_STATE["'][^>]*>([\s\S]*?)<\/script>/gi,
  ];
  for (const rx of stateRegexes) {
    for (const m of html.matchAll(rx)) {
      const raw = (m[1] || '').trim();
      if (!raw) continue;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      walkBounded(parsed, (obj) => {
        const roomId = obj.roomId || obj.room_id || obj.liveRoomId || obj.id_str || null;
        const owner = obj.owner && typeof obj.owner === 'object' ? obj.owner : null;
        const uniqueId =
          (typeof owner?.uniqueId === 'string' && owner.uniqueId.trim()) ||
          (typeof obj.uniqueId === 'string' && obj.uniqueId.trim()) ||
          '';
        const explicitUrl =
          (typeof obj.roomUrl === 'string' && obj.roomUrl) ||
          (typeof obj.liveUrl === 'string' && obj.liveUrl) ||
          '';
        const roomUrl =
          explicitUrl || (uniqueId ? `https://www.tiktok.com/@${uniqueId.replace(/^@/, '')}/live` : '');

        if (!roomId && !explicitUrl) return;
        if (!isAllowedPlatformUrl(roomUrl, 'tiktok')) return;

        const isLive =
          obj.isLive === true ||
          obj.status === 2 ||
          String(obj.liveStatus || obj.status || '').toLowerCase() === 'live';
        const brand = owner?.nickname || uniqueId || obj.shopName || obj.brand || '';

        candidates.push({
          platform: 'tiktok',
          sessionId: roomId ? String(roomId) : null,
          brand: sanitizeText(String(brand), 100),
          shopName: sanitizeText(String(owner?.nickname || brand), 100),
          shopId: owner?.id || owner?.secUid || obj.shopId || null,
          title: sanitizeText(String(obj.title || ''), 140),
          startsAt: obj.startTime ?? obj.scheduleTime ?? obj.create_time ?? null,
          expiresAt: obj.endTime ?? obj.expiresAt ?? null,
          roomUrl,
          linkKind: isLive || /\/live\b/i.test(roomUrl) ? 'room' : 'shop',
          liveVerified: isLive,
          reminderCount: obj.reminderCount ?? null,
          viewerCount: obj.user_count ?? obj.viewerCount ?? obj.stats?.viewerCount ?? null,
          officialDeclared: Boolean(obj.officialBrand || obj.official_store),
          trustOfficialDeclared,
          sourceId,
        });
      });
    }
  }

  return {
    candidates,
    jsOnly: candidates.length === 0 && looksLikeJsShell(html),
  };
}

function extractUrlsFromBlock(blockHtml, plainText) {
  const urls = new Set();
  for (const m of blockHtml.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)) {
    urls.add(decodeHtmlEntities(m[1]).trim());
  }
  for (const m of plainText.matchAll(/https?:\/\/[^\s<>)"']+/gi)) {
    urls.add(m[0].replace(/[.,;!?]+$/, '').trim());
  }
  return [...urls];
}

export function parseTelegramPublicHtml(html, source = {}, options = {}) {
  if (typeof html !== 'string' || !html.trim()) {
    return { candidates: [], jsOnly: false };
  }

  const candidates = [];
  const sourceId = source.id || 'telegram-public';
  const targetPlatform =
    source.platform === 'lazada' || source.platform === 'tiktok' ? source.platform : 'all';
  const fallbackNow = options.now ?? Date.now();

  const blocks = html.split(/(?=<div[^>]*class=["'][^"']*tgme_widget_message_wrap\b)/i);
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    const textMatch = block.match(
      /<div[^>]*class=["'][^"']*tgme_widget_message_text[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
    );
    if (!textMatch) continue;

    const msgHtml = textMatch[1];
    const plainText = stripHtmlToText(msgHtml);
    if (!plainText) continue;

    if (!/(?:^|[^\p{L}])(live|livestream|lazlive|tiktok\s*live|phiên\s*live|lịch\s*live)(?=$|[^\p{L}])/iu.test(plainText)) {
      continue;
    }

    const timeAttrMatch = block.match(/<time[^>]*datetime=["']([^"']+)["']/i);
    const postMs =
      timeAttrMatch && Number.isFinite(Date.parse(timeAttrMatch[1]))
        ? Date.parse(timeAttrMatch[1])
        : fallbackNow;

    const startsMs = parseVietnamDateTime(plainText, postMs);
    if (startsMs === null) continue;

    const urls = extractUrlsFromBlock(msgHtml, plainText);
    let matchedUrl = '';
    let matchedPlatform = '';
    for (const candidateUrl of urls) {
      if ((targetPlatform === 'all' || targetPlatform === 'lazada') && isAllowedPlatformUrl(candidateUrl, 'lazada')) {
        matchedUrl = candidateUrl;
        matchedPlatform = 'lazada';
        break;
      }
      if ((targetPlatform === 'all' || targetPlatform === 'tiktok') && isAllowedPlatformUrl(candidateUrl, 'tiktok')) {
        matchedUrl = candidateUrl;
        matchedPlatform = 'tiktok';
        break;
      }
    }
    if (!matchedUrl || !matchedPlatform) continue;

    const firstLine = plainText
      .split('\n')
      .map((l) => l.replace(/https?:\/\/\S+/gi, '').trim())
      .find(Boolean);
    const title = sanitizeText(firstLine || plainText, 120);
    const postIdMatch = block.match(/data-post=["']([^"']+)["']/i);

    candidates.push({
      platform: matchedPlatform,
      sessionId: null,
      brand: '',
      shopName: '',
      shopId: null,
      title,
      startsAt: startsMs,
      expiresAt: null,
      roomUrl: matchedUrl,
      linkKind: /(\/live\b|lazlive|live\.tiktok\.com)/i.test(matchedUrl) ? 'room' : 'shop',
      liveVerified: false,
      reminderCount: null,
      viewerCount: null,
      officialDeclared: false,
      trustOfficialDeclared: false,
      sourceId: postIdMatch ? `${sourceId}:${postIdMatch[1]}` : sourceId,
    });
  }

  return { candidates, jsOnly: false };
}

export function parsePublicJsonFeed(text, source = {}, options = {}) {
  if (typeof text !== 'string' || !text.trim()) {
    return { candidates: [], jsOnly: false, parseError: 'Phản hồi JSON rỗng' };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { candidates: [], jsOnly: false, parseError: 'Nội dung JSON không hợp lệ' };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.liveSchedule)
      ? parsed.liveSchedule
      : Array.isArray(parsed?.sessions)
        ? parsed.sessions
        : Array.isArray(parsed?.items)
          ? parsed.items
          : Array.isArray(parsed?.data)
            ? parsed.data
            : Array.isArray(parsed?.events)
              ? parsed.events
              : null;

  if (!list) {
    return { candidates: [], jsOnly: false, parseError: 'Không tìm thấy mảng phiên trong JSON' };
  }

  const sourceId = source.id || 'public-json-feed';
  const trustOfficialDeclared = Boolean(source.trustOfficialDeclared);
  const candidates = [];

  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const platform = String(row.platform || source.platform || '').trim().toLowerCase();
    const roomUrl = String(row.room_url || row.roomUrl || row.url || row.link || '').trim();
    const statusText = String(row.status || '').trim().toUpperCase();
    const isLive = statusText === 'LIVE' || row.is_live === true || row.isLive === true;

    candidates.push({
      platform,
      sessionId: row.session_id ?? row.sessionId ?? row.id ?? null,
      brand: sanitizeText(String(row.brand || row.merchant || row.shop_name || row.shopName || ''), 100),
      shopName: sanitizeText(String(row.shop_name || row.shopName || row.brand || ''), 100),
      shopId: row.shop_id ?? row.shopId ?? null,
      title: sanitizeText(String(row.title || row.name || ''), 140),
      startsAt: row.starts_at ?? row.startsAt ?? row.start_time ?? row.startTime ?? null,
      expiresAt: row.expires_at ?? row.expiresAt ?? row.end_time ?? row.endTime ?? null,
      roomUrl,
      linkKind: row.link_kind === 'room' || isLive || /\/live\b|lazlive/i.test(roomUrl) ? 'room' : 'shop',
      liveVerified: isLive,
      reminderCount: row.reminder_count ?? row.reminderCount ?? null,
      viewerCount: row.viewer_count ?? row.viewerCount ?? null,
      officialDeclared: Boolean(row.official_store ?? row.officialStore ?? row.is_official ?? row.isOfficial),
      trustOfficialDeclared,
      sourceId,
    });
  }

  return { candidates, jsOnly: false };
}

function normalizeHttpUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return trimmed;
}

export function parseRenderedJsonResponses(jsonResponses, source = {}, options = {}) {
  if (!Array.isArray(jsonResponses) || jsonResponses.length === 0) {
    return { candidates: [], jsOnly: false, matchedResponses: 0 };
  }

  const parser = source?.parser || '';
  const platform = String(source?.platform || '').trim().toLowerCase();
  const sourceId = source?.id || 'rendered-xhr-json';
  const officialScope = Boolean(source?.officialScope);
  const trustOfficialDeclared = Boolean(source?.trustOfficialDeclared);

  const candidates = [];
  const seen = new Set();
  let matchedResponses = 0;

  function pushUnique(candidate) {
    if (!candidate || !candidate.roomUrl) return;
    const key = `${candidate.platform}|${candidate.sessionId || candidate.roomUrl}|${candidate.startsAt ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(candidate);
  }

  for (const entry of jsonResponses) {
    if (!entry) continue;
    let payload = entry && typeof entry === 'object' && 'data' in entry ? entry.data : entry;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        continue;
      }
    }
    if (!payload || typeof payload !== 'object') continue;

    const beforeCount = candidates.length;

    if (parser === 'public-json-feed') {
      const feedParsed = parsePublicJsonFeed(JSON.stringify(payload), source, options);
      for (const item of feedParsed.candidates || []) {
        pushUnique(item);
      }
    } else if (parser === 'lazmall-html' || platform === 'lazada') {
      walkBounded(payload, (obj) => {
        const roomUrl = normalizeHttpUrl(
          obj.liveUrl || obj.roomUrl || obj.jumpUrl || obj.h5Url || obj.pcUrl || obj.shareUrl || obj.url || ''
        );
        if (!isAllowedPlatformUrl(roomUrl, 'lazada')) return;

        const hasLiveSignal =
          obj.liveId !== undefined ||
          obj.roomId !== undefined ||
          obj.sessionId !== undefined ||
          obj.isLive !== undefined ||
          obj.liveStatus !== undefined ||
          obj.scheduleTime !== undefined ||
          obj.startTime !== undefined ||
          obj.startsAt !== undefined;
        if (!hasLiveSignal) return;

        const brand = obj.shopName || obj.brandName || obj.brand || obj.sellerName || '';
        const isLive =
          obj.isLive === true || String(obj.liveStatus || obj.status || '').toLowerCase() === 'live';

        pushUnique({
          platform: 'lazada',
          sessionId: obj.liveId || obj.roomId || obj.sessionId || null,
          brand: sanitizeText(String(brand || ''), 100),
          shopName: sanitizeText(String(obj.shopName || brand || ''), 100),
          shopId: obj.shopId || obj.sellerId || null,
          title: sanitizeText(String(obj.title || obj.liveTitle || obj.name || ''), 140),
          startsAt: obj.startTime ?? obj.scheduleTime ?? obj.startsAt ?? null,
          expiresAt: obj.endTime ?? obj.expiresAt ?? null,
          roomUrl,
          linkKind: isLive || /lazlive|\/live/i.test(roomUrl) ? 'room' : 'shop',
          liveVerified: isLive,
          reminderCount: obj.reminderCount ?? obj.subscribeCount ?? null,
          viewerCount: obj.viewerCount ?? obj.pv ?? null,
          officialDeclared: Boolean(officialScope || obj.isLazMall || obj.lazmall || obj.isOfficial),
          trustOfficialDeclared: officialScope || Boolean(obj.isLazMall || obj.lazmall),
          sourceId,
        });
      });
    } else if (parser === 'tiktok-public-html' || platform === 'tiktok') {
      walkBounded(payload, (obj) => {
        const roomId = obj.roomId || obj.room_id || obj.liveRoomId || obj.id_str || null;
        const owner =
          obj.owner && typeof obj.owner === 'object'
            ? obj.owner
            : obj.author && typeof obj.author === 'object'
              ? obj.author
              : null;
        const uniqueId =
          (typeof owner?.uniqueId === 'string' && owner.uniqueId.trim()) ||
          (typeof owner?.unique_id === 'string' && owner.unique_id.trim()) ||
          (typeof obj.uniqueId === 'string' && obj.uniqueId.trim()) ||
          (typeof obj.unique_id === 'string' && obj.unique_id.trim()) ||
          '';
        const explicitUrl = normalizeHttpUrl(obj.roomUrl || obj.liveUrl || obj.shareUrl || '');
        const roomUrl =
          explicitUrl || (uniqueId ? `https://www.tiktok.com/@${uniqueId.replace(/^@/, '')}/live` : '');

        if (!roomId && !explicitUrl) return;
        if (!isAllowedPlatformUrl(roomUrl, 'tiktok')) return;

        const isLive =
          obj.isLive === true ||
          obj.status === 2 ||
          String(obj.liveStatus || obj.status || '').toLowerCase() === 'live';
        const brand = owner?.nickname || uniqueId || obj.shopName || obj.brand || '';

        pushUnique({
          platform: 'tiktok',
          sessionId: roomId ? String(roomId) : null,
          brand: sanitizeText(String(brand), 100),
          shopName: sanitizeText(String(owner?.nickname || brand), 100),
          shopId: owner?.id || owner?.secUid || owner?.sec_uid || obj.shopId || null,
          title: sanitizeText(String(obj.title || ''), 140),
          startsAt: obj.startTime ?? obj.scheduleTime ?? obj.create_time ?? obj.startsAt ?? null,
          expiresAt: obj.endTime ?? obj.expiresAt ?? null,
          roomUrl,
          linkKind: isLive || /\/live\b/i.test(roomUrl) ? 'room' : 'shop',
          liveVerified: isLive,
          reminderCount: obj.reminderCount ?? null,
          viewerCount: obj.user_count ?? obj.viewerCount ?? obj.stats?.viewerCount ?? null,
          officialDeclared: Boolean(obj.officialBrand || obj.official_store),
          trustOfficialDeclared,
          sourceId,
        });
      });
    }

    if (candidates.length > beforeCount) {
      matchedResponses += 1;
    }
  }

  return { candidates, jsOnly: false, matchedResponses };
}

export function parseBySourceType(body, source, options = {}) {
  const parser = source?.parser || '';
  switch (parser) {
    case 'lazmall-html':
      return parseLazMallHtml(body, source, options);
    case 'tiktok-public-html':
      return parseTikTokPublicHtml(body, source, options);
    case 'telegram-public':
      return parseTelegramPublicHtml(body, source, options);
    case 'public-json-feed':
      return parsePublicJsonFeed(body, source, options);
    default:
      return { candidates: [], jsOnly: false, parseError: `Bộ đọc nguồn không hỗ trợ: ${parser}` };
  }
}
