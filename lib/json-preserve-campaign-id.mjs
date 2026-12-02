const TARGET_KEYS = new Set(['campaign_id', 'campaignId']);

export function quoteLargeCampaignIds(text) {
 if (typeof text !== 'string' || !text) return text;
 if (!text.includes('campaign') && !text.includes('\\u')) return text;
 const out = [];
 const stack = [];
 let i = 0, lastCopy = 0;
 const n = text.length;
 while (i < n) {
  const ch = text[i];
  if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue; }
  if (ch === '"') {
   const start = i++;
   while (i < n) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] === '"') { i++; break; }
    i++;
   }
   const top = stack[stack.length - 1];
   if (top && top.type === '{' && top.expectKey) {
    try { top.key = JSON.parse(text.slice(start, i)); } catch { top.key = null; }
    top.expectKey = false;
   }
   continue;
  }
  if (ch === '{') {
   const parent = stack[stack.length - 1];
   stack.push({type: '{', expectKey: true, key: null, parentKey: parent && parent.type === '{' ? parent.key : null});
   i++;
   continue;
  }
  if (ch === '[') {
   stack.push({type: '[', expectKey: false, key: null, parentKey: null});
   i++;
   continue;
  }
  if (ch === '}' || ch === ']') { stack.pop(); i++; continue; }
  if (ch === ':') { i++; continue; }
  if (ch === ',') {
   const top = stack[stack.length - 1];
   if (top && top.type === '{') { top.expectKey = true; top.key = null; }
   i++;
   continue;
  }
  if ((ch >= '0' && ch <= '9') || ch === '-') {
   const start = i;
   if (ch === '-') i++;
   const digitsStart = i;
   while (i < n && text[i] >= '0' && text[i] <= '9') i++;
   const digitCount = i - digitsStart;
   let isFloat = false;
   if (i < n && text[i] === '.') {
    isFloat = true;
    i++;
    while (i < n && text[i] >= '0' && text[i] <= '9') i++;
   }
   if (i < n && (text[i] === 'e' || text[i] === 'E')) {
    isFloat = true;
    i++;
    if (i < n && (text[i] === '+' || text[i] === '-')) i++;
    while (i < n && text[i] >= '0' && text[i] <= '9') i++;
   }
   const top = stack[stack.length - 1];
   const isTarget = !isFloat && digitCount >= 16 && top && top.type === '{' && !top.expectKey &&
    (TARGET_KEYS.has(top.key) || (top.key === 'id' && top.parentKey === 'campaign'));
   if (isTarget) {
    out.push(text.slice(lastCopy, start), '"', text.slice(start, i), '"');
    lastCopy = i;
   }
   continue;
  }
  i++;
 }
 if (lastCopy === 0) return text;
 out.push(text.slice(lastCopy));
 return out.join('');
}

export function parseJsonPreserveCampaignId(text) {
 return JSON.parse(quoteLargeCampaignIds(String(text ?? '').replace(/^\uFEFF/, '')));
}

export function wrapFetchPreserveCampaignId(fetchImpl) {
 return async (url, init) => {
  const baseFetch = fetchImpl ?? globalThis.fetch;
  const response = await baseFetch(url, init);
  if (!response || typeof response.text !== 'function' || !response.ok || response.status === 204 || response.status === 205) {
   return response;
  }
  const text = await response.text();
  const safeText = quoteLargeCampaignIds(text);
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(safeText, {status: response.status ?? 200, statusText: response.statusText ?? '', headers});
 };
}
