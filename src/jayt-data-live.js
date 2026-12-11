var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/normalize.js
var H = 36e5;
async function sha(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha, "sha");
function civil(v) {
  const m = String(v ?? "").match(/^(\d{4})\/(\d{2})\/(\d{2})(?: (\d{2}):(\d{2}))?$/);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map((x2) => Number(x2 ?? 0)), n = Date.UTC(y, mo - 1, d, h, mi), x = new Date(n);
  return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d && h < 24 && mi < 60 ? n : null;
}
__name(civil, "civil");
function windowFor(x) {
  const explicit = /* @__PURE__ */ __name((v) => typeof v === "string" && /(?:Z|GMT|[+-]\d\d:?\d\d)$/i.test(v.trim()), "explicit");
  const a2 = Date.parse(x.start_date), b2 = Date.parse(x.end_date);
  if (explicit(x.start_date) && explicit(x.end_date) && Number.isFinite(a2) && Number.isFinite(b2) && b2 > a2) return { basis: "EXPLICIT_PROVIDER_OFFSET", not_before: new Date(a2).toISOString(), stop_display_at: new Date(b2).toISOString(), provider_timezone: "EXPLICIT_SOURCE_OFFSET", exact_expiry_known: true, customer_expiry_label: x.end_date, not_for_countdown: false };
  const a = civil(x.start_time), b = civil(x.end_time);
  if (a !== null && b !== null && b > a) return { basis: "CIVIL_OFFSET_INTERSECTION_UTC_MINUS_12_TO_PLUS_14", not_before: new Date(a + 12 * H).toISOString(), stop_display_at: new Date(b - 14 * H).toISOString(), provider_timezone: null, exact_expiry_known: false, customer_expiry_label: x.end_time, not_for_countdown: true };
  return null;
}
__name(windowFor, "windowFor");
function currentFeedWindow(x, evidence) {
  const original = windowFor(x), o = Date.parse(evidence.observed_at);
  let endpoint;
  try {
    endpoint = new URL(evidence.endpoint);
  } catch {
    return null;
  }
  if (endpoint.origin !== "https://api.accesstrade.vn" || endpoint.pathname !== "/v1/offers_informations/coupon" || endpoint.searchParams.get("is_next_day_coupon") !== "false" || x.status !== 1 || !original || !Number.isFinite(o)) return null;
  const start = civil(x.start_time);
  if (start !== null && start > o + 14 * H) return null;
  if (typeof x.time_left === "string" && (/hết hạn|expired|kết thúc/i.test(x.time_left) || /còn\s*(?:lại\s*)?0\s*ngày\s*0\s*giờ(?:\s*0\s*phút)?\s*$/i.test(x.time_left))) return null;
  return { ...original, basis: "PROVIDER_CURRENT_FEED_STATUS_WITH_CONSERVATIVE_EXPIRY", not_before: evidence.observed_at, stop_display_at: new Date(Math.min(Date.parse(original.stop_display_at), o + 48 * H)).toISOString(), provider_start_time: x.start_time ?? null, provider_end_time: x.end_time ?? null, current_feed_parameter: false, active_at_observation: true, provider_timezone: null, exact_expiry_known: false, not_for_countdown: true };
}
__name(currentFeedWindow, "currentFeedWindow");
var HOSTS = { tikivn: ["tiki.vn"], shopee: ["shopee.vn"], lazada: ["lazada.vn", "www.lazada.vn"], tiktok_cps: ["shop.tiktok.com", "www.tiktok.com"], cellphones_cps: ["cellphones.com.vn"], nxbkimdong: ["nxbkimdong.com.vn"], vexere: ["vexere.com"] };
function route(x, publisher) {
  try {
    const a = new URL(x.aff_link), s = new URL(x.link), d = new URL(a.searchParams.get("url"));
    return a.protocol === "https:" && !a.username && !a.password && !a.port && a.hostname === "go.isclix.com" && a.pathname === `/deep_link/${publisher}/${x.campaign_id}` && a.searchParams.getAll("url").length === 1 && [...a.searchParams.keys()].every((k) => k === "url") && d.href === s.href && s.protocol === "https:" && !s.username && !s.password && !s.port && HOSTS[x.merchant]?.includes(s.hostname);
  } catch {
    return false;
  }
}
__name(route, "route");
function plain(v) {
  return String(v ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 12e3);
}
__name(plain, "plain");
function minimumShopee(text) {
  const matches = [...text.matchAll(/(?:đơn(?:\s+hàng)?\s+từ|tối\s*thiểu)\s+([\d.,]+)\s*(?:vnđ|vnd)(?![\p{L}\d])/giu)];
  const amounts = matches.map((m) => /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\.\d{3})+)$/.test(m[1]) ? Number(m[1].replace(/[.,]/g, "")) : null);
  for (const m of text.matchAll(/(?:đơn(?:\s+hàng)?\s+(?:từ|tối\s*thiểu)|tối\s*thiểu)\s+([\d.,]+)\s*(k|nghìn|triệu|đ|₫)(?![\p{L}\d])/giu)) {
    const grouped = /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\.\d{3})+)$/.test(m[1]);
    const amount = grouped ? m[1].replace(/[.,]/g, "") : m[2].toLowerCase() === "tri\u1EC7u" && /^\d+[.,]\d{1,2}$/.test(m[1]) ? m[1] : null;
    amounts.push(amount === null ? null : minimum("\u0111\u01A1n t\u1EEB " + amount + " " + m[2]));
  }
  return amounts.length && amounts.every((v) => Number.isSafeInteger(v) && v >= 0 && v === amounts[0]) ? amounts[0] : null;
}
__name(minimumShopee, "minimumShopee");
function minimum(text, merchant) {
  if (merchant === "shopee") return minimumShopee(text);
  const m = text.match(/đơn(?:\s+hàng)?\s+(?:từ|tối\s*thiểu)\s+([\d.,]+)\s*(k|nghìn|triệu|đ|₫)/iu);
  if (!m) return null;
  let n = m[1];
  const unit = m[2].toLowerCase();
  if (unit === "\u0111" || unit === "\u20AB") n = n.replace(/[.,]/g, "");
  else n = n.replace(",", ".");
  const v = Number(n) * (unit === "k" || unit === "ngh\xECn" ? 1e3 : unit === "tri\u1EC7u" ? 1e6 : 1);
  return Number.isSafeInteger(v) && v >= 0 ? v : null;
}
__name(minimum, "minimum");
function qualifyRaw(x, evidence, campaigns, publisher, now, routeMatch, window) {
  const reasons = [], observed = Date.parse(evidence.observed_at);
  if (!Number.isFinite(observed) || observed > now || now - observed > 48 * H) reasons.push("SOURCE_STALE_OR_FUTURE");
  if (x.status !== 1) reasons.push("PROVIDER_STATUS_NOT_ACTIVE");
  const campaign = campaigns.find((c) => c.row.id === x.campaign_id && c.row.merchant === x.merchant && c.row.approval === "successful" && String(c.row.status) === "1" && Date.parse(c.evidence.observed_at) <= now && now - Date.parse(c.evidence.observed_at) <= 24 * H);
  if (!campaign) reasons.push("APPROVED_CAMPAIGN_WITNESS_MISSING");
  if (!routeMatch) reasons.push("EXACT_ISSUER_CAMPAIGN_DESTINATION_BINDING_MISSING");
  const w = window;
  if (!w) reasons.push("TIME_WINDOW_UNRESOLVED");
  else if (now < Date.parse(w.not_before)) reasons.push("CONSERVATIVE_WINDOW_NOT_STARTED");
  else if (now >= Date.parse(w.stop_display_at)) reasons.push("EXPIRED_CONSERVATIVE_WINDOW");
  const codes = Array.isArray(x.coupons) ? x.coupons.map((c) => c.coupon_code).filter((v) => typeof v === "string" && /^[A-Za-z0-9_-]{2,100}$/.test(v)) : [];
  if (codes.length !== 1) reasons.push("ONE_REAL_COPY_CODE_REQUIRED");
  const title = plain(x.name), terms = plain(x.content);
  if (!title || !terms) reasons.push("TITLE_AND_TERMS_REQUIRED");
  const min = minimum(title + " " + terms), brand = title.match(/^\[([^\]]+)\]/)?.[1] ?? x.merchant;
  return { record: { id: String(x.id), kind: "COPY_CODE", title, merchant: x.merchant, platform: x.merchant === "tikivn" ? "Tiki" : x.merchant, brand, benefit_label: plain(x.coupons?.[0]?.coupon_desc) || title.replace(/^\[[^\]]+\]-?/, ""), code: codes[0] ?? null, source_url: x.link, affiliate_url: x.aff_link, observed_at: evidence.observed_at, source_endpoint: evidence.endpoint, current_feed: true, is_next_day_coupon: false, provider_status: x.status, provider_start_time: x.start_time ?? null, provider_end_time: x.end_time ?? null, provider_time_left: x.time_left ?? null, terms, customer_minimum_spend: min, minimum_spend_basis: min === null ? "NOT_STATED_IN_TERMS" : "EXPLICIT_PROVIDER_TERMS", provider_structured_min_spend: x.min_spend ?? null, discount_value: x.discount_value ?? null, discount_percentage: x.discount_percentage ?? null, max_value: x.max_value ?? null, conservative_time_window: w, account_approval_evidence: campaign ? { provider: "ACCESSTRADE_CAMPAIGNS", campaign_id: x.campaign_id, merchant: x.merchant, approval: "successful", status: "1", observed_at: campaign.evidence.observed_at, response_sha256: campaign.evidence.response_sha256, response_file: campaign.evidence.file } : null, issuer_evidence: { provider: "ACCESSTRADE_AUTHENTICATED_COUPON_RESPONSE", publisher_id: publisher, campaign_id: x.campaign_id, source_url: x.link, affiliate_url: x.aff_link, response_sha256: evidence.response_sha256, response_file: evidence.file, route_match: !!routeMatch }, source_response_sha256: evidence.response_sha256, commission_guaranteed: false, wallet_saved: false, checkout_eligibility_verified: false }, reasons };
}
__name(qualifyRaw, "qualifyRaw");
function qualify(x, evidence, campaigns, publisher, now, cache) {
  const cached = /* @__PURE__ */ __name((map, key, compute) => {
    if (!map) return compute();
    if (!map.has(key)) map.set(key, compute());
    return map.get(key);
  }, "cached");
  const routeKey = cache ? JSON.stringify([publisher, x.merchant, x.campaign_id, x.link, x.aff_link]) : "";
  const windowKey = cache ? JSON.stringify([evidence.endpoint, evidence.observed_at, x.status, x.start_time, x.end_time, x.start_date, x.end_date, x.time_left]) : "";
  const routeMatch = cached(cache?.routes, routeKey, () => route(x, publisher));
  const window = cached(cache?.windows, windowKey, () => currentFeedWindow(x, evidence));
  const q = qualifyRaw(x, evidence, campaigns, publisher, now, routeMatch, window);
  if (x.merchant === "tikivn" && x.campaign_id === "4348614231480407268" && routeMatch) {
    const cleaned = cached(cache?.cleaned, routeKey, () => {
      const src = new URL(x.link), a = new URL(x.aff_link);
      if (src.searchParams.has("ref") && src.searchParams.get("ref") !== "sansandeals") return null;
      src.searchParams.delete("ref");
      a.searchParams.set("url", src.href);
      return { source_url: src.href, affiliate_url: a.href };
    });
    if (!cleaned) {
      q.reasons.push("UNREVIEWED_REF");
      return q;
    }
    Object.assign(q.record, cleaned);
    Object.assign(q.record.issuer_evidence, cleaned, { raw_source_url: x.link, raw_affiliate_url: x.aff_link, derivation: "REMOVE_ONLY_REF_SANSANDEALS_V1" });
  }
  return q;
}
__name(qualify, "qualify");
function derive(batch, existingIds = [], now = Date.now()) {
  const cache = { routes: /* @__PURE__ */ new Map(), windows: /* @__PURE__ */ new Map(), cleaned: /* @__PURE__ */ new Map() };
  const records = [], held2 = [], duplicates = [], seen = /* @__PURE__ */ new Set(), existing = new Set(existingIds);
  for (const p of batch.pages) for (const x of p.rows) {
    const q = qualify(x, p.evidence, batch.campaigns, batch.publisher_id, now, cache), key = [x.merchant, q.record.code, x.link].join("|");
    if (seen.has(key) || existing.has(String(x.id))) {
      duplicates.push({ id: x.id, reason: existing.has(String(x.id)) ? "EXISTING_TYPED_TIKI_RECORD" : "DUPLICATE_MERCHANT_CODE_SOURCE" });
      continue;
    }
    seen.add(key);
    if (q.reasons.length) held2.push({ record: q.record, state: "BACKLOG_NOT_CURRENT", hold_reasons: q.reasons });
    else records.push(q.record);
  }
  return { records, held: held2, duplicates };
}
__name(derive, "derive");
async function normalize(batch, now = Date.now()) {
  const { records, held: held2, duplicates } = derive(batch, [], now);
  const sorted = [...batch.pages].sort((a, b) => a.page - b.page);
  const contiguous = sorted.every((p, i) => p.page === i + 1 && p.rows.length <= 50 && p.rows.every((r) => r?.merchant === "tikivn"));
  const complete = batch.pagination.complete === true && batch.pagination.campaigns_complete === true && contiguous && sorted.length > 0 && (sorted.at(-1).rows.length < 50 || Number.isSafeInteger(sorted[0].provider_count) && sorted.reduce((n, p) => n + p.rows.length, 0) >= sorted[0].provider_count);
  const payload = { schema: "jayt-voucher-superhub-r24-v1", prepared_at: new Date(now).toISOString(), source_ttl_hours: 48, approval_ttl_hours: 24, complete, pagination_complete: complete, legacy_replacement: complete, records, source_batch_file: "SOURCE_BATCH.json", source_batch_sha256: await sha(JSON.stringify(batch)), counts: { COPY_CODE: records.length, COLLECTIBLE_HUB: 0, SELLER_PROMO: 0 }, cookie_guaranteed: false, commission_guaranteed: false };
  return { payload, held: held2, duplicates };
}
__name(normalize, "normalize");

// src/accesstrade.js
var ORIGIN = "https://api.accesstrade.vn";
var LIMIT = 50;
var MAX_BYTES = 4 * 1024 * 1024;
var MAX_CAMPAIGN_BYTES = 32 * 1024 * 1024; // 11/12 M3: a60317be dung hang nay ma bundle khong khai bao -> ReferenceError -> data_runs UNEXPECTED moi gio
// 11/12 M3 (TĐH P0): data_runs 91, 92 HELD "AbortError" đúng 10,0 giây - danh sách campaign AccessTrade (tới 32 MB) tải quá 10 giây.
// Chờ 45 giây cho campaign, 20 giây cho trang khác; quá giờ thì thử lại một lần, vẫn quá thì ghi mã API_TIMEOUT (không còn UNEXPECTED).
async function get(url, token, fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now, maxBytes = MAX_BYTES) {
  for (let lan = 0; ; lan++) {
    try { return await getOnce(url, token, fetchImpl, now, maxBytes); }
    catch (error) { if (error?.name !== "AbortError") throw error; if (lan >= 1) throw Error("API_TIMEOUT"); }
  }
}
async function getOnce(url, token, fetchImpl, now, maxBytes) {
  const u = new URL(url);
  if (u.origin !== ORIGIN || u.username || u.password) throw Error("API_ORIGIN_REJECTED");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), maxBytes > MAX_BYTES ? 45e3 : 2e4);
  try {
    const response = await fetchImpl(u.href, { method: "GET", headers: { Authorization: "token " + token, Accept: "application/json" }, redirect: "manual", signal: controller.signal });
    // 11/12 M2 (TDH 22:00): ghi ma HTTP that vao data_runs (API_HTTP_OR_CONTENT_TYPE_<so>), 429 = API_RATE_LIMITED_429 -> gian lich, khong vuot.
    if (response.status !== 200) throw Error(response.status === 429 ? "API_RATE_LIMITED_429" : "API_HTTP_OR_CONTENT_TYPE_" + (Number(response.status) || 0));
    if (!/^application\/json/i.test(response.headers.get("content-type") || "")) throw Error("API_HTTP_OR_CONTENT_TYPE_200_NOT_JSON");
    if (Number(response.headers.get("content-length")) > maxBytes) throw Error("MAX_BYTES");
    const text = await response.text();
    if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) throw Error("MAX_BYTES");
    return { text, observed_at: new Date(now()).toISOString() };
  } finally {
    clearTimeout(timer);
  }
}
__name(get, "get");
function envelope(d) {
  const e = Array.isArray(d?.data) ? d : d?.data;
  if (d?.success === false || !e || !Array.isArray(e.data)) throw Error("ENVELOPE_REJECTED");
  return { rows: e.data, count: e.count ?? d.count ?? d.total ?? null };
}
__name(envelope, "envelope");
function space(text, i) {
  while (/\s/.test(text[i] || "") && i < text.length) i++;
  return i;
}
__name(space, "space");
function stringEnd(text, start) {
  let end = start;
  while ((end = text.indexOf('"', end + 1)) !== -1) {
    let slashes = 0;
    for (let i = end - 1; text[i] === "\\"; i--) slashes++;
    if (slashes % 2 === 0) return end + 1;
  }
  throw Error("CAMPAIGN_JSON_REJECTED");
}
__name(stringEnd, "stringEnd");
function valueEnd(text, start) {
  if (text[start] === '"') return stringEnd(text, start);
  if (text[start] !== "{" && text[start] !== "[") {
    let end = start;
    while (end < text.length && !/[\s,}\]]/.test(text[end])) end++;
    if (end === start) throw Error("CAMPAIGN_JSON_REJECTED");
    return end;
  }
  const stack = [text[start]];
  const tokens = /[{}\[\]"]/g;
  tokens.lastIndex = start + 1;
  let match;
  while (match = tokens.exec(text)) {
    const c = match[0];
    if (c === '"') tokens.lastIndex = stringEnd(text, match.index);
    else if (c === "{" || c === "[") stack.push(c);
    else {
      if (stack.pop() !== (c === "}" ? "{" : "[")) throw Error("CAMPAIGN_JSON_REJECTED");
      if (!stack.length) return tokens.lastIndex;
    }
  }
  throw Error("CAMPAIGN_JSON_REJECTED");
}
__name(valueEnd, "valueEnd");
function fields(text, start) {
  if (text[start] !== "{") throw Error("CAMPAIGN_ENVELOPE_REJECTED");
  const result = /* @__PURE__ */ new Map();
  let i = space(text, start + 1);
  while (text[i] !== "}") {
    if (text[i] !== '"') throw Error("CAMPAIGN_JSON_REJECTED");
    const end = stringEnd(text, i);
    const key = JSON.parse(text.slice(i, end));
    if (result.has(key)) throw Error("CAMPAIGN_DUPLICATE_KEY");
    i = space(text, end);
    if (text[i] !== ":") throw Error("CAMPAIGN_JSON_REJECTED");
    const begin = space(text, i + 1);
    i = valueEnd(text, begin);
    result.set(key, { start: begin, end: i });
    i = space(text, i);
    if (text[i] === "}") break;
    if (text[i] !== ",") throw Error("CAMPAIGN_JSON_REJECTED");
    i = space(text, i + 1);
    if (text[i] === "}") throw Error("CAMPAIGN_JSON_REJECTED");
  }
  return result;
}
__name(fields, "fields");
function campaignPage(text) {
  const rootStart = space(text, 0);
  const rootEnd = valueEnd(text, rootStart);
  if (space(text, rootEnd) !== text.length) throw Error("CAMPAIGN_JSON_REJECTED");
  const root = fields(text, rootStart);
  const read = /* @__PURE__ */ __name((map, key) => {
    const span = map.get(key);
    return span ? text.slice(span.start, span.end) : null;
  }, "read");
  if (read(root, "success") === "false") throw Error("ENVELOPE_REJECTED");
  let data = root.get("data");
  if (!data) throw Error("ENVELOPE_REJECTED");
  let inner = root;
  if (text[data.start] === "{") {
    inner = fields(text, data.start);
    if (read(inner, "success") === "false") throw Error("ENVELOPE_REJECTED");
    data = inner.get("data");
  }
  if (!data || text[data.start] !== "[") throw Error("ENVELOPE_REJECTED");
  const selected = [], ids = [];
  let count = 0, i = space(text, data.start + 1);
  while (text[i] !== "]") {
    const end = valueEnd(text, i);
    if (text[i] !== "{" || end >= data.end || ++count > LIMIT) throw Error("PROVIDER_PAGE_LIMIT_VIOLATION");
    const rowFields = fields(text, i);
    const id = read(rowFields, "id");
    if (!id || id.length > 200) throw Error("CAMPAIGN_ID_REJECTED");
    ids.push(JSON.parse(id));
    const hit = text.indexOf('"tikivn"', i);
    const merchant = read(rowFields, "merchant");
    if (hit !== -1 && hit < end && merchant && JSON.parse(merchant) === "tikivn") {
      const raw = text.slice(i, end);
      const row = JSON.parse(raw);
      if (row.merchant === "tikivn") selected.push({ row, raw });
    }
    i = space(text, end);
    if (text[i] === "]") break;
    if (text[i] !== ",") throw Error("CAMPAIGN_JSON_REJECTED");
    i = space(text, i + 1);
    if (text[i] === "]") throw Error("CAMPAIGN_JSON_REJECTED");
  }
  const number = /* @__PURE__ */ __name((key) => {
    const raw = read(inner, key) ?? read(root, key);
    return raw && /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
  }, "number");
  return { selected, ids, rows: count, count: number("count") ?? number("total"), total_page: number("total_page") };
}
__name(campaignPage, "campaignPage");
async function collect(env, { fetchImpl = /* @__PURE__ */ __name((...args) => globalThis.fetch(...args), "fetchImpl"), now = Date.now } = {}) {
  if (!env.ACCESSTRADE_API_TOKEN || !/^\d+$/.test(env.PUBLISHER_ID || "")) throw Error("CONFIG_REQUIRED");
  const captures = [], campaigns = [], pages = [];
  async function capture(file, endpoint, campaign = false) {
    const x = await get(endpoint, env.ACCESSTRADE_API_TOKEN, fetchImpl, now, campaign ? MAX_CAMPAIGN_BYTES : MAX_BYTES);
    const evidence = { file, endpoint, observed_at: x.observed_at };
    if (campaign) return { ...x, evidence };
    evidence.response_sha256 = await sha(x.text);
    captures.push(evidence);
    return { data: JSON.parse(x.text), evidence };
  }
  __name(capture, "capture");
  let campaignsComplete = false;
  const campaignSignatures = /* @__PURE__ */ new Set();
  for (let page = 1; page <= 4; page++) {
    const x = await capture("campaigns-" + page + ".json", ORIGIN + "/v1/campaigns?approval=successful&limit=50&page=" + page, true);
    const e = campaignPage(x.text);
    const signature = JSON.stringify(e.ids);
    if (campaignSignatures.has(signature)) break;
    campaignSignatures.add(signature);
    for (const { row, raw } of e.selected) {
      const evidence = { ...x.evidence, response_sha256: await sha(raw) };
      captures.push(evidence);
      campaigns.push({ row, evidence });
    }
    if (e.rows < LIMIT || e.total_page !== null && page >= e.total_page || e.count !== null && page * LIMIT >= e.count) {
      campaignsComplete = true;
      break;
    }
  }
  const merchants = await capture("merchants.json", ORIGIN + "/v1/offers_informations/merchant_list");
  const listed = (Array.isArray(merchants.data?.data) ? merchants.data.data : []).find((m) => m?.login_name === "tikivn");
  const merchantId = String(listed?.id ?? "");
  if (merchants.data?.success === false || !/^\d+$/.test(merchantId)) throw Error("SCOPED_MERCHANT_NOT_LISTED");
  const seen = /* @__PURE__ */ new Set();
  let stop = "MAX_PAGES_REACHED";
  for (let page = 1; page <= 12; page++) {
    const x = await capture("coupons-" + page + ".json", ORIGIN + "/v1/offers_informations/coupon?limit=50&page=" + page + "&is_next_day_coupon=false&merchant=" + merchantId);
    const e = envelope(x.data);
    if (e.rows.length > LIMIT) throw Error("PROVIDER_PAGE_LIMIT_VIOLATION");
    const signature = JSON.stringify(e.rows.map((r) => r?.id));
    if (seen.has(signature)) {
      stop = "REPEATED_PAGE";
      break;
    }
    seen.add(signature);
    pages.push({ page, rows: e.rows, evidence: x.evidence, provider_count: e.count });
    if (e.rows.some((r) => r?.merchant !== "tikivn")) {
      stop = "MERCHANT_FILTER_NOT_HONORED";
      break;
    }
    if (e.rows.length < LIMIT) {
      stop = "SHORT_PAGE";
      break;
    }
    if (Number.isSafeInteger(e.count) && page * LIMIT >= e.count) {
      stop = "PROVIDER_COUNT_REACHED";
      break;
    }
  }
  if (stop === "SHORT_PAGE" && !pages.some((p) => p.rows.length) && Number(listed.total_offer) > 0) stop = "SCOPED_FEED_EMPTY_WHILE_MERCHANT_LISTS_OFFERS";
  return { schema: "jayt-r24-authenticated-source-batch-v1", created_at: new Date(now()).toISOString(), publisher_id: env.PUBLISHER_ID, captures, campaigns, merchant_response: merchants.data, pages, pagination: { limit: LIMIT, max_pages: 12, campaigns_complete: campaignsComplete, merchant_filter: { login_name: "tikivn", id: merchantId, listed_total_offer: listed.total_offer ?? null }, pages_collected: pages.length, stop_reason: stop, provider_total: pages[0]?.provider_count ?? null, complete: campaignsComplete && (stop === "SHORT_PAGE" || stop === "PROVIDER_COUNT_REACHED") }, public_writes: 0, issued_links: 0, tracking_clicks: 0 };
}
__name(collect, "collect");

// src/fuse.js
function holdReason(payload, previous) {
  if (payload.records.length === 0) return "ZERO_RECORDS";
  if (payload.pagination_complete !== true || payload.complete !== true) return "PAGINATION_INCOMPLETE";
  if (previous && payload.records.length < previous.records * 0.5) return "BELOW_HALF_PREVIOUS_PUBLISHED";
  return null;
}
__name(holdReason, "holdReason");
async function saveSnapshot(db, payload, startedAt, finishedAt) {
  const reason = holdReason(payload, null);
  const records = payload.records.length;
  if (reason) {
    await db.prepare("INSERT INTO data_runs (started_at, finished_at, status, reason, records) VALUES (?, ?, ?, ?, ?)").bind(startedAt, finishedAt, "HELD", reason, records).run();
    return { status: "HELD", reason, records };
  }
  const results = await db.batch([
    db.prepare("INSERT INTO coupon_snapshots (created_at, status, records, payload) SELECT ?, 'PUBLISHED', ?, ? WHERE ? * 2 >= COALESCE((SELECT records FROM coupon_snapshots WHERE status = 'PUBLISHED' ORDER BY id DESC LIMIT 1), 0)").bind(finishedAt, records, JSON.stringify(payload), records),
    db.prepare("INSERT INTO data_runs (started_at, finished_at, status, reason, records) SELECT ?, ?, CASE WHEN changes() = 1 THEN 'PUBLISHED' ELSE 'HELD' END, CASE WHEN changes() = 1 THEN NULL ELSE 'BELOW_HALF_PREVIOUS_PUBLISHED' END, ?").bind(startedAt, finishedAt, records),
    db.prepare("DELETE FROM coupon_snapshots WHERE (SELECT status FROM data_runs ORDER BY id DESC LIMIT 1) = 'PUBLISHED' AND id NOT IN (SELECT id FROM coupon_snapshots ORDER BY id DESC LIMIT 14)")
  ]);
  const published = results[0].meta.changes === 1;
  return { status: published ? "PUBLISHED" : "HELD", reason: published ? null : "BELOW_HALF_PREVIOUS_PUBLISHED", records };
}
__name(saveSnapshot, "saveSnapshot");
async function saveFailure(db, startedAt, finishedAt, code = "UNEXPECTED") {
  const reason = "COLLECTION_OR_NORMALIZATION_FAILED:" + code;
  await db.prepare("INSERT INTO data_runs (started_at, finished_at, status, reason, records) VALUES (?, ?, ?, ?, ?)").bind(startedAt, finishedAt, "HELD", reason, 0).run();
  return { status: "HELD", reason, records: 0 };
}
__name(saveFailure, "saveFailure");
async function savePriceSnapshot(db, candidate) {
  const fields2 = ["product_id", "spid", "requested_at", "received_at", "observed_at", "source_url", "source_date", "source_age_seconds", "expires_at", "seller", "price_vnd", "listing_price_vnd", "reason", "baseline"];
  const previous = "(SELECT price_vnd FROM price_history WHERE product_id = c.product_id AND spid = c.spid AND status = 'PUBLISHED' ORDER BY id DESC LIMIT 1)";
  const results = await db.batch([
    db.prepare(`WITH candidate (${fields2.join(", ")}) AS (VALUES (${fields2.map(() => "?").join(", ")})), checked AS (
   SELECT c.*, CASE
    WHEN c.reason IS NOT NULL THEN c.reason
    WHEN NOT EXISTS (SELECT 1 FROM tiki_products t WHERE t.product_id = c.product_id AND t.spid = c.spid AND t.enabled = 1 AND t.baseline = c.baseline) THEN 'PRODUCT_CONFIG_CHANGED'
    WHEN c.requested_at < COALESCE((SELECT requested_at FROM prices p WHERE p.product_id = c.product_id AND p.spid = c.spid), '') THEN 'OUT_OF_ORDER'
    WHEN c.price_vnd * 2 < ${previous} OR c.price_vnd * 2 > ${previous} * 3 THEN 'PRICE_JUMP'
    ELSE NULL END AS hold_reason FROM candidate c
   ) INSERT INTO price_history (product_id, spid, requested_at, received_at, observed_at, source_url, source_date, source_age_seconds, expires_at, seller, price_vnd, listing_price_vnd, status, reason)
   SELECT product_id, spid, requested_at, received_at, observed_at, source_url, source_date, source_age_seconds, expires_at, seller, price_vnd, listing_price_vnd, CASE WHEN hold_reason IS NULL THEN 'PUBLISHED' ELSE 'HELD' END, hold_reason FROM checked`).bind(...fields2.map((field) => candidate[field] ?? null)),
    db.prepare(`INSERT INTO prices (product_id, spid, history_id, requested_at, received_at, observed_at, source_url, source_date, source_age_seconds, expires_at, seller, price_vnd, listing_price_vnd, status, reason)
   SELECT product_id, spid, id, requested_at, received_at, observed_at, source_url, source_date, source_age_seconds, expires_at, seller, CASE WHEN status = 'PUBLISHED' THEN price_vnd END, CASE WHEN status = 'PUBLISHED' THEN listing_price_vnd END, status, reason FROM price_history WHERE id = last_insert_rowid()
   ON CONFLICT (product_id, spid) DO UPDATE SET history_id = excluded.history_id, requested_at = excluded.requested_at, received_at = excluded.received_at, observed_at = excluded.observed_at, source_url = excluded.source_url, source_date = excluded.source_date, source_age_seconds = excluded.source_age_seconds, expires_at = excluded.expires_at, seller = excluded.seller, price_vnd = excluded.price_vnd, listing_price_vnd = excluded.listing_price_vnd, status = excluded.status, reason = excluded.reason
   WHERE excluded.requested_at >= prices.requested_at`),
    db.prepare("UPDATE tiki_products SET last_attempt_at = MAX(COALESCE(last_attempt_at, ?), ?) WHERE product_id = ? AND spid = ?").bind(candidate.requested_at, candidate.requested_at, candidate.product_id, candidate.spid),
    db.prepare("SELECT status, reason, product_id, spid FROM price_history WHERE id = last_insert_rowid()")
  ]);
  return results[3].results[0];
}
__name(savePriceSnapshot, "savePriceSnapshot");

// config/campaign-permissions.json
var campaign_permissions_default = {
  schema: "jayt-campaign-permissions-v1",
  basis: "docs-argon/QUY_CHUAN.md (31/10/2026), DATA_C.md CDX-02; Con Cung/Klook retain the existing scripts/deal-feed-job.mjs domain policy",
  publisherId: "7056405346456083290",
  lazada_at_approved: false,
  channels: {
    shopee: { domain: "shopee.vn", campaignId: "4751584435713464237", affiliateAccount: "tritran7", campaign: "APPROVED", api: "AVAILABLE", link: "ISSUED_LINK_REQUIRED", image: "OFFICIAL_FEED_ONLY", publication: "ALLOWED_WITH_GUARD" },
    tiktokshop: { domain: "tiktok.com", campaignId: "6648523843406889655", campaign: "APPROVED", api: "AVAILABLE", link: "ISSUED_LINK_REQUIRED", image: "OFFICIAL_FEED_ONLY", publication: "ALLOWED_WITH_GUARD" },
    lazada: { domain: "lazada.vn", campaignId: "5087153089503673507", portalId: "143", campaign: "PENDING_APPROVAL", api: "AVAILABLE", link: "ISSUED_LINK_REQUIRED", image: "OFFICIAL_FEED_ONLY", publication: "HELD" },
    lazaffiliate: { domain: "lazada.vn", memberId: "262501305", campaign: "APPROVED", api: "NOT_VERIFIED", link: "ISSUED_LINK_REQUIRED", image: "NOT_VERIFIED", publication: "ALLOWED_WITH_GUARD" },
    tiki: { domain: "tiki.vn", campaignId: "4348614231480407268", campaign: "APPROVED", api: "AVAILABLE", link: "ISSUED_LINK_REQUIRED", image: "PERMITTED_FOR_MATCHING_PRODUCT", publication: "ALLOWED_WITH_GUARD" },
    cellphones: { domain: "cellphones.com.vn", campaignId: "6259155740535091857", campaign: "APPROVED", api: "AVAILABLE", link: "ISSUED_LINK_REQUIRED", image: "OFFICIAL_FEED_ONLY", publication: "ALLOWED_WITH_GUARD" },
    concung: { domain: "concung.com", campaignId: "5204532880919025215", campaign: "APPROVED", api: "AVAILABLE", link: "ISSUED_LINK_REQUIRED", image: "OFFICIAL_FEED_ONLY", publication: "ALLOWED_WITH_GUARD" },
    klookvn: { domain: "klook.com", campaignId: "4704521809526929067", campaign: "APPROVED", api: "AVAILABLE", link: "ISSUED_LINK_REQUIRED", image: "OFFICIAL_FEED_ONLY", publication: "ALLOWED_WITH_GUARD" },
    "shopee-direct": { domain: "shopee.vn", account: "tritran7", campaign: "APPROVED", api: "NOT_VERIFIED", link: "ISSUED_LINK_REQUIRED", image: "NOT_VERIFIED", publication: "HELD" },
    "tiktok-creator": { domain: "tiktok.com", campaign: "NOT_VERIFIED", api: "NOT_VERIFIED", link: "NOT_VERIFIED", image: "NOT_VERIFIED", publication: "HELD" }
  }
};

// lib/data-window.mjs
function sourceTime(value) {
  if (typeof value !== "string") return NaN;
  const civil2 = value.match(/^(\d{4})\/(\d{2})\/(\d{2})(?: (\d{2}):(\d{2}))?$/);
  const normalized = civil2 ? `${civil2[1]}-${civil2[2]}-${civil2[3]}T${civil2[4] ?? "00"}:${civil2[5] ?? "00"}:00+07:00` : value;
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/);
  if (!match) return NaN;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() + 1 !== month || calendar.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return NaN;
  if (match[7] !== "Z" && (Number(match[7].slice(1, 3)) > 14 || Number(match[7].slice(4)) > 59 || Number(match[7].slice(1, 3)) === 14 && Number(match[7].slice(4)) !== 0)) return NaN;
  return Date.parse(normalized);
}
__name(sourceTime, "sourceTime");
function freshWindow(observedAt, expiresAt, now, ttl) {
  const observed = sourceTime(observedAt), expires = sourceTime(expiresAt);
  return Number.isFinite(now) && observed <= now && now - observed < ttl && expires > now && expires > observed;
}
__name(freshWindow, "freshWindow");

// lib/truth-and-affiliate-guard.mjs
var aliases = { tikivn: "tiki", tiktok: "tiktokshop", "tiktok-shop": "tiktokshop", "tiktok shop": "tiktokshop" };
var own = /* @__PURE__ */ __name((value, key) => Object.prototype.hasOwnProperty.call(value, key), "own");
var present = /* @__PURE__ */ __name((value) => value !== null && value !== void 0, "present");
function https(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash ? url : null;
  } catch {
    return null;
  }
}
__name(https, "https");
function channelFor(record, config) {
  const keys = ["platform", "merchant"].filter((key) => present(record[key]) && record[key] !== "").map((key) => typeof record[key] === "string" ? record[key].toLowerCase() : record[key]).map((key) => own(aliases, key) ? aliases[key] : key);
  if (record.affiliateEvidence?.provider === "LAZAFFILIATE") {
    for (let i = 0; i < keys.length; i++) if (keys[i] === "lazada") keys[i] = "lazaffiliate";
    if (!keys.length && record.domain === "lazada.vn") keys.push("lazaffiliate");
  }
  if (keys.some((key) => !own(config.channels, key))) return { reason: "UNKNOWN_CHANNEL" };
  if (new Set(keys).size > 1) return { reason: "CHANNEL_DECLARATION_MISMATCH" };
  const channel = keys.length ? config.channels[keys[0]] : Object.values(config.channels).find((c) => c.domain === record.domain);
  if (channel && present(record.domain) && record.domain !== channel.domain) return { channel, reason: "CHANNEL_DOMAIN_MISMATCH" };
  return { channel };
}
__name(channelFor, "channelFor");
function affiliateReason(value, channel, record, config) {
  const link = https(value);
  if (!link) return "INVALID_AFF_LINK";
  if (record.affiliateEvidence?.provider === "SHOPEE_AFFILIATE") {
    const proof = record.affiliateEvidence;
    if (channel.domain !== "shopee.vn" || proof.account !== channel.affiliateAccount || !channel.affiliateAccount || proof.issuedLink !== value || link.hostname !== "s.shopee.vn" || !/^\/[A-Za-z0-9]+$/.test(link.pathname) || link.search) return "AFFILIATE_OWNERSHIP_UNVERIFIED";
    return null;
  }
  if (channel.memberId) {
    const proof = record.affiliateEvidence;
    if (link.hostname !== "s.lazada.vn" || !/^\/s\.[A-Za-z0-9]+$/.test(link.pathname) || link.search || proof?.memberId !== channel.memberId || proof?.issuedLink !== value || proof?.provider !== "LAZAFFILIATE") return "AFFILIATE_OWNERSHIP_UNVERIFIED";
    return null;
  }
  if (link.hostname !== "go.isclix.com") return "UNWRAPPED_AFF_LINK";
  const match = link.pathname.match(/^\/deep_link\/([0-9]+)(?:\/([0-9]+))?$/);
  if (!match || match[1] !== config.publisherId) return "AFFILIATE_OWNERSHIP_UNVERIFIED";
  if (match[2] && match[2] !== channel.campaignId) return "AFFILIATE_CAMPAIGN_MISMATCH";
  if (link.searchParams.getAll("url").length !== 1 || [...link.searchParams.keys()].some((key) => key !== "url")) return "INVALID_AFF_LINK";
  const destination = https(link.searchParams.get("url"));
  if (!destination || ![channel.domain, "www." + channel.domain].includes(destination.hostname)) return "AFFILIATE_DESTINATION_MISMATCH";
  const source = https(record.product_url ?? record.source_url);
  if (source && !source.pathname.startsWith("/api/") && [channel.domain, "www." + channel.domain].includes(source.hostname) && source.href !== destination.href) return "AFFILIATE_DESTINATION_MISMATCH";
  if (channel.domain === "tiki.vn" && record.product_id && /^\d+$/.test(String(record.product_id))) {
    if (destination.pathname.match(/-p([1-9]\d*)\.html$/)?.[1] !== String(record.product_id) || record.spid && destination.searchParams.get("spid") !== String(record.spid)) return "AFFILIATE_DESTINATION_MISMATCH";
  }
  return null;
}
__name(affiliateReason, "affiliateReason");
var metrics = {
  freeship: "shipping",
  rating: "rating",
  rating_avg: "rating",
  ratingAverage: "rating",
  rating_average: "rating",
  stars: "rating",
  reviewCount: "reviews",
  review_count: "reviews",
  ratingCount: "reviews",
  rating_count: "reviews",
  review_count_total: "reviews",
  sold: "sales",
  sold_count: "sales",
  soldCount: "sales",
  units_sold: "sales",
  productSold: "sales",
  stock: "stock",
  stock_count: "stock",
  stockCount: "stock",
  inventory: "stock",
  has_inventory: "inventory",
  countdown: "countdown",
  countdownSeconds: "countdown",
  countdown_seconds: "countdown",
  time_left: "countdown"
};
function evidenceTime(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
}
__name(evidenceTime, "evidenceTime");
function expiryTime(value) {
  if (typeof value !== "string") return NaN;
  const local = civil(value);
  if (local !== null) return local - 14 * 36e5;
  const date2 = value.match(/^(\d{4})-(\d{2})-(\d{2})T/);
  return date2 && civil(date2.slice(1).join("/")) !== null ? evidenceTime(value) : NaN;
}
__name(expiryTime, "expiryTime");
function shopeeUnknownExpiry(record, key, channel, now) {
  if (!["end_time", "provider_end_time"].includes(key) || record[key] !== "2038/01/18 00:00" || channel?.domain !== "shopee.vn" || record.expiry_known !== false || record.expires_at !== null || present(record.expiresAt) || record.current_feed !== true || record.provider_status !== 1 || record.is_next_day_coupon !== false) return false;
  const observed = evidenceTime(record.observed_at), source = https(record.source_endpoint);
  return Number.isFinite(observed) && observed <= now && now - observed < 48 * 36e5 && source?.origin === "https://api.accesstrade.vn" && source.pathname === "/v1/offers_informations/coupon" && source.searchParams.get("is_next_day_coupon") === "false";
}
__name(shopeeUnknownExpiry, "shopeeUnknownExpiry");
function validProof(proof, value, now, record, channel, goRoutes) {
  const observed = evidenceTime(proof?.observed_at);
  if (!proof || !channel || !Object.is(proof.value, value) || !Number.isFinite(observed) || observed > now || now - observed > 3 * 864e5) return false;
  const source = https(proof.source_url);
  if (!source) return false;
  const action = record.aff_link || record.affiliate_url || record.goPath;
  const affiliate = https(goRoutes[action] || action);
  const product = https(record.product_url) || https(record.source_url) || https(affiliate?.searchParams.get("url"));
  if (!product || ![channel.domain, "www." + channel.domain].includes(product.hostname) || product.pathname === "/") return false;
  if (source.href === product.href) return true;
  const endpoint = channel.domain === "tiktok.com" ? "/v1/tiktokshop_product_feeds" : "/v1/datafeeds";
  if (channel.api !== "AVAILABLE" || source.origin !== "https://api.accesstrade.vn" || source.pathname !== endpoint || source.searchParams.has("domain") && source.searchParams.get("domain") !== channel.domain) return false;
  return https(proof.product_url)?.href === product.href;
}
__name(validProof, "validProof");
function guardRecord(record, { now = Date.now(), config = campaign_permissions_default, goRoutes = {}, purpose } = {}) {
  const reasons = [], details = [];
  const add = /* @__PURE__ */ __name((code, field) => {
    if (!reasons.includes(code)) reasons.push(code);
    if (field) details.push({ code, field });
  }, "add");
  if (!record || typeof record !== "object" || Array.isArray(record)) return { status: "HELD", reasons: ["INVALID_RECORD"], details: [] };
  if (!Number.isFinite(now)) return { status: "HELD", reasons: ["INVALID_GUARD_CLOCK"], details: [] };
  if (record.status === "HELD" || record.state === "HELD") add("UPSTREAM_HELD");
  const { channel, reason: channelReason } = channelFor(record, config);
  if (channelReason) add(channelReason);
  if (!channel && !channelReason) add("UNKNOWN_CHANNEL");
  else if (channel && (channel.campaign !== "APPROVED" || channel.publication !== "ALLOWED_WITH_GUARD")) add("CAMPAIGN_NOT_APPROVED");
  else if (channel && channel.link !== "ISSUED_LINK_REQUIRED") add("LINK_NOT_PERMITTED");
  const candidates = ["aff_link", "affiliate_url", "goPath"].filter((key) => present(record[key]) && record[key] !== "");
  const privatePrice = purpose === "price-observation" && channel?.domain === "tiki.vn" && /^[1-9]\d{0,19}$/.test(record.product_id) && /^[1-9]\d{0,19}$/.test(record.spid) && Number.isSafeInteger(record.price_vnd) && record.price_vnd > 0 && Number.isSafeInteger(record.listing_price_vnd) && record.listing_price_vnd >= record.price_vnd && !Object.keys(record.publicLinks || {}).length;
  if (!candidates.length && !privatePrice) add("MISSING_AFF_LINK");
  const checkLink = /* @__PURE__ */ __name((value, field) => {
    let link = value;
    if (typeof link === "string" && link.startsWith("/go/")) {
      if (!/^\/go\/[A-Za-z0-9_-]+\/?$/.test(link) || !own(goRoutes, link)) {
        add("UNVERIFIED_GO_PATH", field);
        return;
      }
      link = goRoutes[link];
    }
    if (channel) {
      const reason = affiliateReason(link, channel, record, config);
      if (reason) add(reason, field);
    }
  }, "checkLink");
  for (const key of candidates) checkLink(record[key], key);
  for (const [key, value] of Object.entries(record.publicLinks || {})) checkLink(value, "publicLinks." + key);
  const inspect = /* @__PURE__ */ __name((object, prefix = "") => {
    for (const [field, kind] of Object.entries(metrics)) {
      const value = object[field];
      if (!present(value)) continue;
      const path = prefix + field, proof = record.fieldEvidence?.[path];
      if (!validProof(proof, value, now, record, channel, goRoutes)) {
        add("UNSOURCED_" + kind.toUpperCase(), path);
        continue;
      }
      if (kind === "rating" && (typeof value !== "number" || value <= 0 || value > 5)) add("INVALID_RATING", path);
      else if (["inventory", "shipping"].includes(kind) && typeof value !== "boolean") add("INVALID_" + (kind === "inventory" ? "STOCK" : "SHIPPING"), path);
      else if (!["rating", "inventory", "shipping", "countdown"].includes(kind) && (!Number.isSafeInteger(value) || value < 0)) add("INVALID_" + kind.toUpperCase(), path);
      if (kind === "countdown") {
        const expiry = evidenceTime(proof.expires_at);
        if (!Number.isFinite(expiry) || expiry <= now || expiry - now >= 48 * 36e5 || proof.exact !== true || !Number.isSafeInteger(value) || Math.abs(value - Math.floor((expiry - now) / 1e3)) > 1) add("UNSOURCED_COUNTDOWN", path);
      }
    }
  }, "inspect");
  inspect(record);
  if (record.marketplaceEvidence && typeof record.marketplaceEvidence === "object") inspect(record.marketplaceEvidence, "marketplaceEvidence.");
  const listing = record.listingPrice ?? record.listing_price_vnd ?? record.original_price;
  const sale = record.salePrice ?? record.price_vnd ?? record.sales_price;
  const discount = record.discount_rate ?? record.discountRate ?? record.discount_percentage;
  if (present(listing) && present(sale) && Number(listing) <= Number(sale) && (Number(discount) > 0 || record.source_price_lower === true || record.isDiscounted === true)) add("FAKE_DISCOUNT_STRIPPED");
  for (const key of ["expires_at", "expiresAt", "end_time", "provider_end_time"]) {
    if (!present(record[key])) continue;
    const expiry = expiryTime(record[key]);
    if (!Number.isFinite(expiry)) add("SUSPICIOUS_EXPIRY", key);
    else if (expiry <= now) add("EXPIRED", key);
    else if (!shopeeUnknownExpiry(record, key, channel, now) && Number(record[key].slice(0, 4)) >= new Date(now).getUTCFullYear() + 5) add("SUSPICIOUS_EXPIRY", key);
  }
  return { status: reasons.length ? "HELD" : "AVAILABLE", reasons, details };
}
__name(guardRecord, "guardRecord");
function guardFeed(records, options = {}) {
  const held2 = [];
  for (const [index, record] of records.entries()) {
    const result = guardRecord(record, options);
    if (result.status === "HELD") held2.push({ index, id: record?.id ?? record?.product_id ?? record?.spid ?? index, ...result });
  }
  return { status: held2.length ? "HELD" : "AVAILABLE", checked: records.length, held: held2 };
}
__name(guardFeed, "guardFeed");
function affiliateTracking(value, config = campaign_permissions_default) {
  const url = https(value), parameters = {};
  if (!url) return { found: false, parameters };
  for (const key of ["af_siteid", "uls_trackid", "utm_source", "utm_medium"]) {
    if (url.searchParams.getAll(key).length > 1) return { found: false, parameters: {} };
    if (url.searchParams.has(key)) parameters[key] = url.searchParams.get(key);
  }
  return { parameters, found: parameters.af_siteid === config.publisherId || Boolean(parameters.uls_trackid?.trim()) || /^an_\S+/.test(parameters.utm_source ?? "") && /^affiliates?$/i.test(parameters.utm_medium ?? "") };
}
__name(affiliateTracking, "affiliateTracking");
function affiliateHopAllowed(value, channel, config = campaign_permissions_default) {
  const url = https(value), domain = config.channels[channel]?.domain;
  const hosts2 = [
    "go.isclix.com",
    "click.accesstrade.vn",
    domain,
    "www." + domain,
    ...channel === "shopee" ? ["s.shopee.vn"] : channel === "lazada" ? ["s.lazada.vn"] : []
  ];
  return Boolean(url && hosts2.includes(url.hostname) && !/\/(login|signin|checkout|cart|oauth)(?:\/|$)/i.test(url.pathname));
}
__name(affiliateHopAllowed, "affiliateHopAllowed");
function redirectResultPass(result, channel, config = campaign_permissions_default) {
  const source = https(result?.source_url), final = https(result?.final_url);
  if (!source || !final || ![config.channels[channel]?.domain, "www." + config.channels[channel]?.domain].includes(final.hostname) || ![config.channels[channel]?.domain, "www." + config.channels[channel]?.domain].includes(source.hostname) || source.pathname !== final.pathname || result?.status !== "PASS" || !(result.http_status >= 200 && result.http_status < 300) || !affiliateTracking(final.href, config).found || result.page_check === "BLOCKED_OR_LOGIN" || result.page_check === "UNCONFIRMED_CONTENT_TYPE" || !affiliateHopAllowed(final.href, channel, config)) return false;
  for (const [key, value] of source.searchParams) if (!/^utm_/i.test(key) && final.searchParams.get(key) !== value) return false;
  const steps = result.steps;
  if (!Array.isArray(steps) || !steps.length || steps.length > 8 || steps.some((step) => !step || typeof step !== "object" || Array.isArray(step) || !affiliateHopAllowed(step.url, channel, config)) || steps[0].url !== result.start_url || steps.at(-1).url !== result.final_url || steps.at(-1).status !== result.http_status || steps.at(-1).location != null) return false;
  for (let i = 0; i < steps.length - 1; i++) {
    if (![301, 302, 303, 307, 308].includes(steps[i].status) || steps[i].location !== steps[i + 1].url) return false;
  }
  return guardRecord({
    platform: channel,
    product_url: result.source_url,
    aff_link: result.start_url,
    affiliateEvidence: result.affiliateEvidence
  }, { config }).status === "AVAILABLE";
}
__name(redirectResultPass, "redirectResultPass");

// src/tiki.js
var TIKI_BATCH_SIZE = 3;
var PRICE_TTL_MS = 12 * 36e5;
var MAX_BYTES2 = 256 * 1024;
var iso = /* @__PURE__ */ __name((now) => new Date(now()).toISOString(), "iso");
var positive = /* @__PURE__ */ __name((value) => Number.isSafeInteger(value) && value > 0, "positive");
var identifier = /* @__PURE__ */ __name((value) => /^(?:[1-9]\d{0,19})$/.test(String(value ?? "")), "identifier");
function requireSource(condition, code) {
  if (!condition) throw Error(code);
}
__name(requireSource, "requireSource");
function identity(row) {
  const b = JSON.parse(row.baseline);
  requireSource(identifier(row.product_id) && identifier(row.spid), "PRODUCT_CONFIG_INVALID");
  requireSource(b.id === "tiki:" + row.product_id && b.seller?.seller_product_id === row.spid, "PRODUCT_CONFIG_INVALID");
  requireSource(identifier(b.seller.id) && b.seller.name && b.seller.sku && b.title && b.image?.source_url, "PRODUCT_CONFIG_INVALID");
  const source = new URL(b.source_url);
  const route2 = new URL(b.affiliate_url);
  const api = new URL(b.product_api);
  requireSource(source.origin === "https://tiki.vn" && !source.username && !source.password, "PRODUCT_CONFIG_INVALID");
  requireSource(route2.origin === "https://go.isclix.com" && !route2.username && !route2.password && route2.pathname === "/deep_link/7056405346456083290/4348614231480407268" && route2.searchParams.get("url") === b.source_url, "PRODUCT_CONFIG_INVALID");
  requireSource(api.href === "https://tiki.vn/api/v2/products/" + row.product_id + "?spid=" + row.spid, "PRODUCT_CONFIG_INVALID");
  return b;
}
__name(identity, "identity");
function deriveTikiPrice(base, product) {
  requireSource(String(product?.id) === base.id.slice(5), "PRODUCT_ID_MISMATCH");
  const seller = product.current_seller;
  requireSource(seller && String(seller.product_id) === base.seller.seller_product_id && String(seller.id) === String(base.seller.id) && seller.name === base.seller.name && seller.sku === base.seller.sku, "SELLER_MISMATCH");
  requireSource(product.name === base.title, "TITLE_MISMATCH");
  const variant = product.configurable_products?.find((x) => String(x.id) === base.seller.seller_product_id);
  const media = [...(product.images || []).flatMap((x) => [x.base_url, x.large_url]), ...(variant?.images || []).flatMap((x) => [x.base_url, x.large_url])];
  requireSource(media.includes(base.image.source_url), "IMAGE_MISMATCH");
  if (base.selected_variant) requireSource(variant && variant.price === product.price && [variant.option1, variant.option2].filter(Boolean).join(" \xB7 ") === base.selected_variant, "VARIANT_MISMATCH");
  requireSource(product.inventory_status === "available" && Number.isFinite(product.stock_item?.qty) && product.stock_item.qty > 0, "OUT_OF_STOCK");
  requireSource(positive(product.price), "PRICE_MISSING_OR_INVALID");
  requireSource(seller.price === product.price, "SELLER_PRICE_MISMATCH");
  requireSource(positive(product.original_price) && product.original_price >= product.price, "LISTING_PRICE_MISSING_OR_INVALID");
  requireSource(Number.isFinite(product.rating_average) && product.rating_average >= 0 && product.rating_average <= 5 && Number.isSafeInteger(product.review_count) && product.review_count >= 0, "PRODUCT_EVIDENCE_INVALID");
  const sold = product.quantity_sold?.value ?? null;
  requireSource(sold === null || Number.isSafeInteger(sold) && sold >= 0, "PRODUCT_EVIDENCE_INVALID");
  return { price_vnd: product.price, listing_price_vnd: product.original_price, seller: JSON.stringify(seller) };
}
__name(deriveTikiPrice, "deriveTikiPrice");
async function readBody(response, signal) {
  requireSource(Number(response.headers.get("content-length")) <= MAX_BYTES2, "PRODUCT_TOO_LARGE");
  const reader = response.body?.getReader();
  requireSource(reader, "PRODUCT_BODY_MISSING");
  const abort = /* @__PURE__ */ __name(() => {
    void reader.cancel().catch(() => {
    });
  }, "abort");
  signal.addEventListener("abort", abort, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      requireSource(size <= MAX_BYTES2, "PRODUCT_TOO_LARGE");
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {
    });
    reader.releaseLock();
  }
}
__name(readBody, "readBody");
async function collectTikiPrice(row, { fetchImpl = /* @__PURE__ */ __name((...args) => globalThis.fetch(...args), "fetchImpl"), now = Date.now } = {}) {
  const candidate = { product_id: row.product_id, spid: row.spid, baseline: row.baseline, requested_at: iso(now), received_at: null, observed_at: null, source_url: null, source_date: null, source_age_seconds: null, expires_at: null, seller: null, price_vnd: null, listing_price_vnd: null, reason: null };
  let response;
  const controller = new AbortController();
  let rejectTimeout;
  const timeout = new Promise((_resolve, reject) => {
    rejectTimeout = reject;
  });
  const timer = setTimeout(() => {
    controller.abort();
    rejectTimeout(Error("PRODUCT_TIMEOUT"));
  }, 1e4);
  try {
    const base = identity(row);
    candidate.source_url = base.product_api;
    candidate.seller = JSON.stringify(base.seller);
    const work = /* @__PURE__ */ __name(async () => {
      response = await fetchImpl(base.product_api, { method: "GET", headers: { Accept: "application/json" }, redirect: "manual", cache: "no-store", signal: controller.signal });
      if (controller.signal.aborted) {
        await response.body?.cancel().catch(() => {
        });
        controller.signal.throwIfAborted();
      }
      candidate.received_at = iso(now);
      requireSource(response.status === 200, "PRODUCT_HTTP");
      requireSource(/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") || ""), "PRODUCT_CONTENT_TYPE");
      const text = await readBody(response, controller.signal);
      candidate.observed_at = iso(now);
      const sourceDate = Date.parse(response.headers.get("date"));
      const rawAge = response.headers.get("age");
      const age = rawAge === null ? 0 : /^\d+$/.test(rawAge) ? Number(rawAge) : NaN;
      requireSource(Number.isFinite(sourceDate) && Number.isSafeInteger(age) && age >= 0, "SOURCE_CLOCK_MISSING_OR_INVALID");
      candidate.source_date = new Date(sourceDate).toISOString();
      candidate.source_age_seconds = age;
      const received = Date.parse(candidate.received_at), observed = Date.parse(candidate.observed_at);
      const sourceAt = Math.min(sourceDate, received - age * 1e3);
      requireSource(received >= Date.parse(candidate.requested_at) && observed >= received && sourceDate <= received + 3e5 && observed - sourceAt < PRICE_TTL_MS, "SOURCE_CLOCK_STALE_OR_INVALID");
      candidate.expires_at = new Date(sourceAt + PRICE_TTL_MS).toISOString();
      Object.assign(candidate, deriveTikiPrice(base, JSON.parse(text)));
    }, "work");
    await Promise.race([work(), timeout]);
  } catch (error) {
    const codes = /^(?:PRODUCT_(?:CONFIG_INVALID|ID_MISMATCH|EVIDENCE_INVALID|TOO_LARGE|BODY_MISSING|TIMEOUT|HTTP|CONTENT_TYPE)|SELLER_(?:MISMATCH|PRICE_MISMATCH)|TITLE_MISMATCH|IMAGE_MISMATCH|VARIANT_MISMATCH|OUT_OF_STOCK|PRICE_MISSING_OR_INVALID|LISTING_PRICE_MISSING_OR_INVALID|SOURCE_CLOCK_(?:MISSING_OR_INVALID|STALE_OR_INVALID))$/;
    candidate.reason = codes.test(error?.message || "") ? error.message : "PRODUCT_FETCH_OR_PARSE_FAILED";
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {
    });
  }
  return candidate;
}
__name(collectTikiPrice, "collectTikiPrice");
async function runTikiPrices(env, options = {}) {
  const db = env.JAYT_DATA_DB;
  const { results: products } = await db.prepare("SELECT product_id, spid, baseline FROM tiki_products WHERE enabled = 1 ORDER BY last_attempt_at IS NOT NULL, last_attempt_at, product_id, spid LIMIT ?").bind(TIKI_BATCH_SIZE).all();
  const results = [];
  for (const row of products || []) {
    const candidate = await collectTikiPrice(row, options);
    if (!candidate.reason) {
      const guard = guardRecord({ ...candidate, merchant: "tiki", aff_link: identity(row).affiliate_url }, { now: (options.now || Date.now)() });
      if (guard.status === "HELD") {
        candidate.reason = "AFFILIATE_AND_TRUTH_GUARD:" + guard.reasons.join(",");
        results.push({ ...await savePriceSnapshot(db, candidate), guard });
        continue;
      }
    }
    results.push(await savePriceSnapshot(db, candidate));
  }
  return { status: results.length ? "COMPLETE" : "HELD", reason: results.length ? null : "TIKI_PRODUCTS_MISSING", records: results.length, results };
}
__name(runTikiPrices, "runTikiPrices");

// lib/traffic.mjs
var trafficDay = /* @__PURE__ */ __name((now) => new Date(now + 7 * 36e5).toISOString().slice(0, 10), "trafficDay");
var platforms = ["shopee", "tiktokshop", "lazada", "tiki", "cellphones", "partner"];
function trafficPlatform(value) {
  const key = String(value ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return platforms.includes(key) ? key : "partner";
}
__name(trafficPlatform, "trafficPlatform");
function trafficSource(value, origin) {
  if (!value) return "direct";
  try {
    const url = new URL(value);
    if (url.origin === origin) return "internal";
    if (/(^|\.)(google\.(?:com|com\.vn|vn|co\.uk|com\.sg)|bing\.com|duckduckgo\.com)$/.test(url.hostname)) return "search";
    if (/(^|\.)(facebook\.com|tiktok\.com|instagram\.com|zalo\.me)$/.test(url.hostname)) return "social";
  } catch {
  }
  return "other";
}
__name(trafficSource, "trafficSource");
function trafficDevice(agent) {
  return /ipad|tablet/i.test(agent) ? "tablet" : /mobile|android|iphone/i.test(agent) ? "mobile" : "desktop";
}
__name(trafficDevice, "trafficDevice");
function eligibleTraffic(request) {
  return !/bot|crawler|spider|headless|preview|slurp/i.test(request.headers.get("User-Agent") ?? "") && !/prefetch|prerender/i.test(request.headers.get("Sec-Purpose") ?? request.headers.get("Purpose") ?? "") && request.headers.get("DNT") !== "1" && request.headers.get("Sec-GPC") !== "1";
}
__name(eligibleTraffic, "eligibleTraffic");

// lib/community.mjs
var COMMUNITY_WRITE = "INSERT INTO community_events (coupon_id, type, observed_at) VALUES (?, ?, ?)";

// lib/snapshot-store.mjs
var SNAPSHOT_READ = "SELECT payload FROM site_snapshot_current WHERE id = 1";

// src/community.js
async function recordCommunity(request, env, { couponId, type, now = Date.now() } = {}) {
  if (!env?.JAYT_DATA_DB || env.TRAFFIC_DISABLED === "1" || !eligibleTraffic(request) || !["copy_code", "go"].includes(type) || typeof couponId !== "string") return;
  await env.JAYT_DATA_DB.prepare("DELETE FROM community_events WHERE observed_at <= ?").bind(new Date(now - 864e5).toISOString()).run();
  await env.JAYT_DATA_DB.prepare(COMMUNITY_WRITE).bind(couponId, type, new Date(now).toISOString()).run();
}
__name(recordCommunity, "recordCommunity");
async function communityFetch(request, env, { now = Date.now() } = {}) {
  const url = new URL(request.url), reply2 = /* @__PURE__ */ __name((status) => new Response(null, { status, headers: { "Cache-Control": "no-store" } }), "reply");
  if (url.pathname !== "/studio-api/copy-code") return null;
  if (request.method !== "POST") return reply2(405);
  if (request.headers.get("Origin") !== url.origin || Number(request.headers.get("Content-Length") ?? 0) > 512) return reply2(403);
  if (!env?.JAYT_DATA_DB || env.TRAFFIC_DISABLED === "1") return reply2(503);
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 512) return reply2(413);
    body = JSON.parse(raw);
  } catch {
    return reply2(400);
  }
  if (!body || Object.keys(body).length !== 1 || typeof body.couponId !== "string" || body.couponId.length > 250) return reply2(400);
  try {
    const row = await env.JAYT_DATA_DB.prepare(SNAPSHOT_READ).first();
    const { snapshot } = JSON.parse(row.payload);
    const item = !snapshot.fixtureOnly && snapshot.shelves.filter((s) => s.id.startsWith("vouchers-")).flatMap((s) => s.items).find((item2) => item2.id === body.couponId && item2.code && item2.status === "AVAILABLE" && Date.parse(item2.source?.checkedAt) <= now && Date.parse(item2.expiresAt) > now);
    if (!item) return reply2(409);
    await recordCommunity(request, env, { couponId: item.id, type: "copy_code", now });
    return reply2(204);
  } catch {
    return reply2(503);
  }
}
__name(communityFetch, "communityFetch");

// src/traffic.js
async function trafficItem(id, platform = "partner") {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([trafficPlatform(platform), String(id)])));
  return Array.from(new Uint8Array(hash).slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
__name(trafficItem, "trafficItem");
async function recordTraffic(request, env, { kind, platform = "site", id = "page", now = Date.now(), source } = {}) {
  if (env?.TRAFFIC_DISABLED === "1" || !env?.JAYT_DATA_DB || !eligibleTraffic(request)) return;
  const url = new URL(request.url), db = env.JAYT_DATA_DB;
  const item = kind === "view" ? "page" : await trafficItem(id, platform);
  await db.prepare(`INSERT INTO traffic_daily (day, kind, platform, item, source, device, total)
 SELECT ?, ?, ?, ?, ?, ?, 1 FROM traffic_control WHERE id = 1 AND enabled = 1
 ON CONFLICT (day, kind, platform, item, source, device) DO UPDATE SET total = total + 1`).bind(
    trafficDay(now),
    kind,
    kind === "view" ? "site" : trafficPlatform(platform),
    item,
    source ?? trafficSource(request.headers.get("Referer"), url.origin),
    trafficDevice(request.headers.get("User-Agent") ?? "")
  ).run();
}
__name(recordTraffic, "recordTraffic");
function queueTraffic(request, env, ctx, event) {
  const task = recordTraffic(request, env, event).catch(() => {
    console.warn("TRAFFIC_WRITE_UNAVAILABLE");
  });
  if (ctx?.waitUntil) {
    ctx.waitUntil(task);
    return;
  }
  return task;
}
__name(queueTraffic, "queueTraffic");
async function trafficFetch(request, env) {
  const community = await communityFetch(request, env);
  if (community) return community;
  if (new URL(request.url).pathname !== "/studio-api/view") return null;
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  if (request.headers.get("Origin") !== new URL(request.url).origin || Number(request.headers.get("Content-Length") ?? 0) > 200) return new Response(null, { status: 403, headers });
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 200) throw Error();
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400, headers });
  }
  const source = ["direct", "internal", "search", "social", "other"].includes(body?.source) ? body.source : "other";
  try {
    await recordTraffic(request, env, { kind: "view", source });
    return new Response(null, { status: 204, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
__name(trafficFetch, "trafficFetch");

// src/discovery.js
var HOUR = 36e5;
var DISCOVERY_BUCKETS = { books: 35, coffee_offers: 5, cinema_dn: 5, events_dn: 5 };
var CINEMAS = { cgv: "cgv.vn", galaxy: "galaxycine.vn", metiz: "metiz.vn", lotte: "lottecinemavn.com", starlight: "starlight.vn" };
var TTL = { books: 72 * HOUR, coffee_offers: 7 * 24 * HOUR, cinema_dn: 24 * HOUR, events_dn: 7 * 24 * HOUR, cross_sell: 72 * HOUR, book_coupons: 48 * HOUR };
var clean = /* @__PURE__ */ __name((value) => typeof value === "string" && value.trim() && !/[<>]/.test(value), "clean");
var https2 = /* @__PURE__ */ __name((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash ? url : null;
  } catch {
    return null;
  }
}, "https");
var hostMatches = /* @__PURE__ */ __name((url, domain) => url && domain && [domain, "www." + domain].includes(url.hostname), "hostMatches");
var need = /* @__PURE__ */ __name((ok, reason) => {
  if (!ok) throw Error(reason);
}, "need");
function discoveryReason(record, now = Date.now()) {
  try {
    need(record && Object.hasOwn(TTL, record.bucket) && /^[a-zA-Z0-9:_-]{1,160}$/.test(record.id) && clean(record.title), "IDENTITY_REQUIRED");
    need(record.status === "AVAILABLE", "NOT_AVAILABLE");
    need(https2(record.source_url), "SOURCE_REQUIRED");
    need(freshWindow(record.observed_at, record.expires_at, now, TTL[record.bucket]) && sourceTime(record.expires_at) <= sourceTime(record.observed_at) + TTL[record.bucket], "STALE_OR_EXPIRED");
    if (record.not_before !== void 0) need(sourceTime(record.not_before) <= now, "NOT_STARTED");
    if (record.bucket === "events_dn") {
      need(clean(record.location) && sourceTime(record.start_at) < sourceTime(record.end_at) && sourceTime(record.end_at) > now && sourceTime(record.expires_at) <= sourceTime(record.end_at), "EVENT_WINDOW_REQUIRED");
      if (record.recurring === true) need(freshWindow(record.exceptions_checked_at, record.expires_at, now, 7 * 24 * HOUR), "EXCEPTIONS_CHECK_REQUIRED");
    }
    if (["books", "cross_sell"].includes(record.bucket) || record.product_deal === true) {
      need(Number.isSafeInteger(record.price_vnd) && record.price_vnd > 0 && Number.isSafeInteger(record.listing_price_vnd) && BigInt(record.price_vnd) * 100n <= BigInt(record.listing_price_vnd) * 80n, "DISCOUNT_BELOW_20");
      need(https2(record.image_url) && record.in_stock === true, "PRODUCT_EVIDENCE_REQUIRED");
    }
    if (record.link_policy === "OFFICIAL_NO_AFFILIATE") {
      const source = https2(record.source_url), action = https2(record.action_url);
      need(["cinema_dn", "events_dn"].includes(record.bucket) && clean(record.reviewed_by) && clean(record.no_affiliate_reason), "LINK_REVIEW_REQUIRED");
      need(action?.href === source?.href, "OFFICIAL_LINK_MISMATCH");
      if (record.bucket === "cinema_dn") need(hostMatches(source, CINEMAS[record.cinema]), "OFFICIAL_CINEMA_REQUIRED");
      else need(["danangfantasticity.com", "danang.gov.vn"].some((domain) => hostMatches(source, domain)), "OFFICIAL_EVENT_SOURCE_REQUIRED");
    } else {
      const channel = record.partner_channel;
      const config = channel ? { ...campaign_permissions_default, channels: { ...campaign_permissions_default.channels, [record.merchant]: channel } } : campaign_permissions_default;
      if (channel) need(["highlands", "thecoffeehouse", "phela", "kimdong"].includes(record.merchant) && channel.campaign === "APPROVED" && channel.publication === "ALLOWED_WITH_GUARD" && /^\d+$/.test(channel.campaignId) && hostMatches(https2(record.source_url), { highlands: "highlandscoffee.com.vn", thecoffeehouse: "thecoffeehouse.com", phela: "phela.vn", kimdong: "nxbkimdong.com.vn" }[record.merchant]), "PARTNER_CHANNEL_INVALID");
      need(guardRecord({
        merchant: record.merchant,
        product_id: record.product_id,
        spid: record.spid,
        source_url: record.source_url,
        aff_link: record.affiliate_url,
        affiliateEvidence: record.affiliateEvidence,
        publicLinks: { source: record.affiliate_url }
      }, { now, config }).status === "AVAILABLE", "AFFILIATE_INVALID");
    }
    return null;
  } catch (error) {
    return /^[A-Z_0-9]+$/.test(error.message) ? error.message : "RECORD_INVALID";
  }
}
__name(discoveryReason, "discoveryReason");
function redirectVerified(record, witness, now) {
  if (record.link_policy === "OFFICIAL_NO_AFFILIATE") return false;
  const final = https2(witness?.final_url), source = https2(record.source_url);
  const observed = sourceTime(witness?.observed_at);
  return witness?.affiliate_url === record.affiliate_url && witness?.publisher_id === campaign_permissions_default.publisherId && observed <= now && now - observed < 24 * HOUR && final?.hostname === source?.hostname && final?.pathname === source?.pathname && (!source?.searchParams.has("spid") || final?.searchParams.get("spid") === source.searchParams.get("spid")) && ["aff_id", "aff_sid", "affiliate_id", "publisher_id", "click_id"].includes(witness?.tracking_key) && typeof witness.tracking_value === "string" && witness.tracking_value.length > 0 && final.searchParams.get(witness.tracking_key) === witness.tracking_value && (!["aff_id", "affiliate_id", "publisher_id"].includes(witness.tracking_key) || witness.tracking_value === campaign_permissions_default.publisherId);
}
__name(redirectVerified, "redirectVerified");
function inventoryHealth(records, { now = Date.now(), fixtureOnly = false, publication = "HELD_REDIRECT_NOT_CHECKED" } = {}) {
  return Object.entries(DISCOVERY_BUCKETS).map(([bucket_key, min_threshold]) => {
    const tracked = records.filter((record) => record.bucket === bucket_key);
    const active = tracked.filter((record) => !discoveryReason(record, now));
    const published = publication === "PUBLISHED" && !fixtureOnly;
    return {
      bucket_key,
      active_count: published ? active.length : null,
      candidate_count: active.length,
      total_tracked: tracked.length,
      fresh_24h_count: published ? active.filter((record) => now - sourceTime(record.observed_at) < 24 * HOUR).length : null,
      last_observed_at: active.map((record) => record.observed_at).sort().at(-1) ?? null,
      min_threshold,
      health_state: published ? active.length >= min_threshold ? "OK" : active.length ? "LOW" : "HIDDEN" : "UNVERIFIED",
      fixtureOnly,
      publication
    };
  });
}
__name(inventoryHealth, "inventoryHealth");
var json = /* @__PURE__ */ __name((data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } }), "json");
async function discoveryFetch(request, env, { now = Date.now(), ctx } = {}) {
  const url = new URL(request.url);
  if (!["/v1/discovery", "/v1/inventory-health", "/go/discovery"].includes(url.pathname)) return null;
  if (request.method !== "GET") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  if (!env.JAYT_DATA_DB) return json({ error: "DISCOVERY_STORE_UNAVAILABLE" }, 503);
  const rows = await env.JAYT_DATA_DB.prepare(`SELECT payload, redirect_witness FROM discovery_records WHERE status = 'AVAILABLE' AND observed_at <= ? AND expires_at > ? ORDER BY id LIMIT 501`).bind(new Date(now).toISOString(), new Date(now).toISOString()).all();
  if (rows.results?.length > 500) return json({ error: "DISCOVERY_RECORD_LIMIT" }, 503);
  const records = (rows.results || []).flatMap((row) => {
    try {
      const record = JSON.parse(row.payload), witness = JSON.parse(row.redirect_witness || "null");
      return !record.fixtureOnly && !discoveryReason(record, now) && redirectVerified(record, witness, now) ? [record] : [];
    } catch {
      return [];
    }
  });
  if (url.pathname === "/v1/inventory-health") {
    const totals = await env.JAYT_DATA_DB.prepare("SELECT bucket_key, COUNT(*) AS total_tracked FROM discovery_records GROUP BY bucket_key").bind().all();
    const buckets = inventoryHealth(records, { now, publication: "PUBLISHED" }).map((bucket) => ({
      ...bucket,
      total_tracked: totals.results?.find((row) => row.bucket_key === bucket.bucket_key)?.total_tracked ?? 0
    }));
    return json({ schema: "jayt-inventory-health-v1", observed_at: new Date(now).toISOString(), buckets });
  }
  if (url.pathname === "/go/discovery") {
    const record = records.find((row) => row.id === url.searchParams.get("id"));
    if (record) await queueTraffic(request, env, ctx, { kind: "click", platform: record.merchant, id: record.id, now });
    return record ? new Response(null, { status: 302, headers: { Location: record.affiliate_url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } }) : json({ error: "EXPIRED_OR_UNVERIFIED" }, 410);
  }
  return json({ records: records.map((record) => {
    const go_path = "/go/discovery?id=" + encodeURIComponent(record.id);
    return {
      id: record.id,
      bucket: record.bucket,
      title: record.title,
      price_vnd: record.price_vnd,
      listing_price_vnd: record.listing_price_vnd,
      image_url: record.image_url,
      book: record.book,
      editorial: record.editorial,
      terms: record.terms,
      codes: record.codes,
      location: record.location,
      start_at: record.start_at,
      end_at: record.end_at,
      kind: record.kind,
      observed_at: record.observed_at,
      expires_at: record.expires_at,
      source_url: go_path,
      go_path
    };
  }) });
}
__name(discoveryFetch, "discoveryFetch");

// config/site-snapshot-v1.schema.json
var site_snapshot_v1_schema_default = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "urn:jayt:site-snapshot-v1",
  type: "object",
  additionalProperties: false,
  required: ["schema", "generatedAt", "fixtureOnly", "shelves"],
  properties: {
    schema: { const: "site-snapshot-v1" },
    generatedAt: { type: "string", format: "date-time" },
    fixtureOnly: { type: "boolean" },
    resolverEnabled: { type: "boolean" },
    community: { type: "object", additionalProperties: { type: "object", additionalProperties: false, required: ["copies_24h", "as_of"], properties: { copies_24h: { type: "integer", minimum: 1 }, as_of: { type: "string", format: "date-time" } } } },
    under50k: { type: "array", items: { $ref: "#/$defs/text" } },
    assistantCombos: { type: "object" },
    swipeDecks: { $ref: "#/$defs/swipeDecks" },
    copy: { $ref: "#/$defs/copy" },
    bestCouponByBasket: { type: "object", additionalProperties: false, required: ["100000", "300000", "500000", "1000000"], properties: { "100000": { type: "object", additionalProperties: false, required: ["shopee", "tiktokshop", "lazada", "tiki", "cellphones"], properties: { shopee: { $ref: "#/$defs/basketCoupon" }, tiktokshop: { $ref: "#/$defs/basketCoupon" }, lazada: { $ref: "#/$defs/basketCoupon" }, tiki: { $ref: "#/$defs/basketCoupon" }, cellphones: { $ref: "#/$defs/basketCoupon" } } }, "300000": { type: "object", additionalProperties: false, required: ["shopee", "tiktokshop", "lazada", "tiki", "cellphones"], properties: { shopee: { $ref: "#/$defs/basketCoupon" }, tiktokshop: { $ref: "#/$defs/basketCoupon" }, lazada: { $ref: "#/$defs/basketCoupon" }, tiki: { $ref: "#/$defs/basketCoupon" }, cellphones: { $ref: "#/$defs/basketCoupon" } } }, "500000": { type: "object", additionalProperties: false, required: ["shopee", "tiktokshop", "lazada", "tiki", "cellphones"], properties: { shopee: { $ref: "#/$defs/basketCoupon" }, tiktokshop: { $ref: "#/$defs/basketCoupon" }, lazada: { $ref: "#/$defs/basketCoupon" }, tiki: { $ref: "#/$defs/basketCoupon" }, cellphones: { $ref: "#/$defs/basketCoupon" } } }, "1000000": { type: "object", additionalProperties: false, required: ["shopee", "tiktokshop", "lazada", "tiki", "cellphones"], properties: { shopee: { $ref: "#/$defs/basketCoupon" }, tiktokshop: { $ref: "#/$defs/basketCoupon" }, lazada: { $ref: "#/$defs/basketCoupon" }, tiki: { $ref: "#/$defs/basketCoupon" }, cellphones: { $ref: "#/$defs/basketCoupon" } } } } },
    rolling14DayJourney: { type: "array", items: { type: "object" } },
    shelves: { type: "array", minItems: 14, items: { $ref: "#/$defs/shelf" } }
  },
  $defs: {
    swipeDecks: {
      type: "object",
      additionalProperties: false,
      required: ["dailyQuickSwipe", "swapCandidates", "headToHeadPairs", "coverage"],
      properties: {
        dailyQuickSwipe: { type: "array", maxItems: 12, items: { $ref: "#/$defs/swipeCard" } },
        swapCandidates: { type: "array", items: { $ref: "#/$defs/swipeCard" } },
        headToHeadPairs: { type: "array", items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "groupKey", "budgetVnd", "itemIds"],
          properties: {
            id: { $ref: "#/$defs/text" },
            groupKey: { $ref: "#/$defs/text" },
            budgetVnd: { enum: [1e5, 3e5, 5e5] },
            itemIds: { type: "array", minItems: 2, maxItems: 3, items: { $ref: "#/$defs/text" } }
          }
        } },
        coverage: { type: "object", additionalProperties: false, required: ["status", "missingReasons"], properties: {
          status: { enum: ["READY", "PARTIAL", "EMPTY"] },
          missingReasons: { type: "array", items: { $ref: "#/$defs/text" } }
        } }
      }
    },
    swipeCard: {
      type: "object",
      additionalProperties: false,
      required: ["id", "shelfId", "title", "platform", "groupKey", "kind", "priceVnd", "image", "source", "expiresAt", "goPath", "threeSecondSummary", "bestCouponInline", "swapCandidateIds"],
      properties: {
        id: { $ref: "#/$defs/text" },
        shelfId: { $ref: "#/$defs/text" },
        title: { $ref: "#/$defs/text" },
        platform: { $ref: "#/$defs/text" },
        groupKey: { $ref: "#/$defs/text" },
        kind: { enum: ["product", "venue"] },
        venueId: { $ref: "#/$defs/text" },
        priceVnd: { type: "integer", minimum: 1 },
        image: { type: "string", minLength: 1 },
        source: { $ref: "#/$defs/source" },
        expiresAt: { type: "string", format: "date-time" },
        goPath: { type: "string", pattern: "^/go/snapshot-[A-Za-z0-9_-]+$" },
        threeSecondSummary: { type: "array", minItems: 3, maxItems: 3, items: { $ref: "#/$defs/copyEntry" } },
        bestCouponInline: { anyOf: [{ type: "null" }, { $ref: "#/$defs/inlineCoupon" }] },
        swapCandidateIds: { type: "array", minItems: 1, maxItems: 2, items: { $ref: "#/$defs/text" } }
      }
    },
    inlineCoupon: {
      type: "object",
      additionalProperties: false,
      required: ["couponId", "code", "discountVnd", "remainingVnd", "terms", "source", "expiresAt"],
      properties: {
        couponId: { $ref: "#/$defs/text" },
        code: { $ref: "#/$defs/text" },
        discountVnd: { type: "integer", minimum: 1 },
        remainingVnd: { type: "integer", minimum: 1 },
        terms: { $ref: "#/$defs/text" },
        source: { $ref: "#/$defs/source" },
        expiresAt: { type: "string", format: "date-time" }
      }
    },
    basketCoupon: { type: "object", additionalProperties: false, required: ["couponId", "discount_vnd", "backupCoupons", "paymentPromo", "reason"], properties: { couponId: { $ref: "#/$defs/nullableText" }, discount_vnd: { type: "number", minimum: 0 }, backupCoupons: { type: "array", items: { type: "object", additionalProperties: false, required: ["couponId", "discount_vnd"], properties: { couponId: { $ref: "#/$defs/text" }, discount_vnd: { type: "number", minimum: 1 } } } }, paymentPromo: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["couponId", "discount_vnd", "method"], properties: { couponId: { $ref: "#/$defs/text" }, discount_vnd: { type: "number", minimum: 1 }, method: { type: "string", enum: ["VNPAY", "MoMo", "ZaloPay", "MOMO", "ZALOPAY"] } } }] }, reason: { $ref: "#/$defs/text" } } },
    copy: {
      type: "object",
      additionalProperties: false,
      required: ["tips", "blockLeads", "generatedAt"],
      properties: {
        generatedAt: { type: "string", format: "date-time" },
        tips: { type: "array", items: { $ref: "#/$defs/copyEntry" } },
        blockLeads: { type: "object" }
      }
    },
    copyEntry: {
      type: "object",
      additionalProperties: false,
      required: ["id", "template", "variant", "values", "text", "sources", "checkedAt", "expiresAt"],
      properties: {
        id: { $ref: "#/$defs/text" },
        template: { $ref: "#/$defs/text" },
        variant: { type: "number", enum: [0, 1, 2, 3, 4] },
        values: { type: "object" },
        text: { $ref: "#/$defs/text" },
        checkedAt: { type: "string", format: "date-time" },
        expiresAt: { type: "string", format: "date-time" },
        sources: { type: "array", minItems: 1, items: { $ref: "#/$defs/copySource" } }
      }
    },
    copySource: {
      type: "object",
      additionalProperties: false,
      required: ["shelfId", "itemId", "label", "checkedAt", "goPath"],
      properties: {
        shelfId: { $ref: "#/$defs/text" },
        itemId: { $ref: "#/$defs/text" },
        label: { $ref: "#/$defs/text" },
        checkedAt: { type: "string", format: "date-time" },
        goPath: { type: "string", pattern: "^/go/snapshot-[A-Za-z0-9_-]+$" },
        event: { $ref: "#/$defs/text" },
        startsAt: { type: "string", format: "date-time" },
        expiresAt: { type: "string", format: "date-time" }
      }
    },
    text: { type: "string", minLength: 1, pattern: "^(?!.*(?:[<>]|https?://|javascript:|data:))[\\s\\S]+$" },
    nullableText: { anyOf: [{ type: "null" }, { $ref: "#/$defs/text" }] },
    goPath: { anyOf: [{ type: "null" }, { type: "string", pattern: "^/go/snapshot-[A-Za-z0-9_-]+$" }] },
    source: {
      type: "object",
      additionalProperties: false,
      required: ["label", "checkedAt", "goPath"],
      properties: { label: { $ref: "#/$defs/text" }, checkedAt: { type: "string", format: "date-time" }, goPath: { $ref: "#/$defs/goPath" } }
    },
    item: {
      type: "object",
      additionalProperties: false,
      required: ["id", "rank", "title", "platform", "image", "source", "expiresAt", "reason", "status", "statusReason", "goPath", "priceVnd", "terms", "code"],
      properties: {
        id: { $ref: "#/$defs/text" },
        rank: { type: "number", minimum: 1 },
        title: { $ref: "#/$defs/text" },
        platform: { $ref: "#/$defs/text" },
        image: { anyOf: [{ type: "null" }, { type: "string", pattern: `^(?:/(?!/)[A-Za-z0-9_./-]+|https://[^\\s<>"'\\\\]+)$` }] },
        source: { $ref: "#/$defs/source" },
        expiresAt: { type: "string", format: "date-time" },
        reason: { $ref: "#/$defs/text" },
        status: { enum: ["AVAILABLE", "NEEDS_AFFILIATE"] },
        statusReason: { $ref: "#/$defs/text" },
        goPath: { $ref: "#/$defs/goPath" },
        priceVnd: { anyOf: [{ type: "null" }, { type: "number", minimum: 1 }] },
        terms: { $ref: "#/$defs/nullableText" },
        code: { $ref: "#/$defs/nullableText" },
        rating_avg: { type: "number", minimum: 0, maximum: 5 },
        rating: { type: "number", minimum: 0, maximum: 5 },
        rating_count: { type: "integer", minimum: 0 },
        sold: { type: "integer", minimum: 0 },
        freeship: { type: "boolean" },
        meta_fetched_at: { type: "string", format: "date-time" },
        review_count: { type: "integer", minimum: 0 },
        ratingSource: { type: "object", additionalProperties: false, required: ["checkedAt", "goPath"], properties: {
          checkedAt: { type: "string", format: "date-time" },
          goPath: { $ref: "#/$defs/goPath" }
        } },
        decision: { type: ["object", "null"] },
        swipeGroup: { $ref: "#/$defs/text" },
        venueId: { $ref: "#/$defs/text" },
        bestCouponInline: { $ref: "#/$defs/inlineCoupon" },
        priceIntegrityBadge: { type: "string", pattern: "^(?:\u0110\xFAng gi\xE1 \u0111\xE1y 30 ng\xE0y|R\u1EBB h\u01A1n trung b\xECnh th\xE1ng [0-9.]+\u0111)$" },
        personalization: { $ref: "#/$defs/personalization" },
        freeshipHighlight: { type: "boolean" },
        openingHours: {
          type: "object",
          additionalProperties: false,
          required: ["schedule", "checkedAt", "expiresAt"],
          properties: { schedule: { type: "object" }, checkedAt: { type: "string", format: "date-time" }, expiresAt: { type: "string", format: "date-time" } }
        },
        isOpenNow: { type: ["boolean", "null"] },
        closesAtLabel: { $ref: "#/$defs/nullableText" },
        nextShowtimes: { type: "array", items: { type: "string", format: "date-time" } },
        rating_age: { enum: ["P", "K", "T13", "T16", "T18", "C"] },
        next_showtime: { type: "string", format: "date-time" },
        spotlight: { type: "boolean" },
        poster: { type: "string", pattern: `^https://[^\\s<>"'\\\\]+$` },
        posterSource: { type: "object", additionalProperties: false, required: ["registryId", "checkedAt", "expiresAt"], properties: {
          registryId: { $ref: "#/$defs/text" },
          checkedAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" }
        } },
        ticket_price: { type: "integer", minimum: 1e4, maximum: 1e6 },
        ticketPriceSource: { type: "object", additionalProperties: false, required: ["label", "ticketField", "checkedAt", "expiresAt"], properties: {
          label: { $ref: "#/$defs/text" },
          ticketField: { type: "string", pattern: "^ticket:[a-z0-9_-]+$" },
          checkedAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" }
        } }
      }
    },
    personalization: {
      type: "object",
      additionalProperties: false,
      properties: {
        district: { type: "string", enum: ["hai-chau", "thanh-khe", "son-tra", "ngu-hanh-son", "lien-chieu", "cam-le", "hoa-vang"] },
        tastes: { type: "array", items: { $ref: "#/$defs/text" } },
        applicableItemIds: { type: "array", items: { $ref: "#/$defs/text" } },
        voucher: {
          type: "object",
          additionalProperties: false,
          required: ["scope", "kind", "value", "minSpendVnd", "minPeople"],
          properties: {
            scope: { type: "string", enum: ["item", "group"] },
            kind: { type: "string", enum: ["fixed", "percent"] },
            value: { type: "number", minimum: 1 },
            minSpendVnd: { type: "number", minimum: 0 },
            minPeople: { type: "number", minimum: 1 },
            maxDiscountVnd: { type: "number", minimum: 1 }
          }
        }
      }
    },
    shelf: {
      type: "object",
      additionalProperties: false,
      required: ["id", "title", "status", "emptyReason", "items"],
      properties: {
        id: { enum: ["deals", "vouchers-shopee", "vouchers-tiktokshop", "vouchers-lazada", "vouchers-tiki", "vouchers-cellphones", "danang-places", "danang-cinemas", "danang-events", "danang-coffee", "books", "countdown11", "quick-picks", "my-cabinet"] },
        title: { $ref: "#/$defs/text" },
        status: { enum: ["READY", "EMPTY"] },
        emptyReason: { $ref: "#/$defs/nullableText" },
        items: { type: "array", items: { $ref: "#/$defs/item" } }
      }
    }
  }
};

// lib/importers/shopee-csv-importer.mjs
var MAX_SOURCE_AGE_MS = 3 * 864e5;

// lib/fair-ranking.mjs
var PLATFORM_TARGETS = Object.freeze({ shopee: 0.3, tiktokshop: 0.2, lazada: 0.2, tiki: 0.15, partners: 0.15 });
var aliases2 = { "tikivn": "tiki", "tiktok": "tiktokshop", "tiktok shop": "tiktokshop", "tiktok-shop": "tiktokshop", "cellphones_cps": "cellphones", "lazaffiliate": "lazada" };
function platformKey(record) {
  const key = String(record.platform || record.merchant || record.partner || "").trim().toLowerCase();
  return aliases2[key] || key;
}
__name(platformKey, "platformKey");

// lib/coupon-matcher.mjs
var integer = /* @__PURE__ */ __name((value) => Number.isSafeInteger(value) && value >= 0, "integer");
var itemPrice = /* @__PURE__ */ __name((item) => {
  const price2 = item.observedPrice ?? item.price_vnd ?? item.priceVnd ?? item.salePrice;
  return Number.isSafeInteger(price2) && price2 > 0 && item.priceKind !== "VARIANT_RANGE" ? price2 : null;
}, "itemPrice");
function discountAmount(benefit, amount) {
  if (!integer(amount) || !benefit) return null;
  const { kind, discount_value: value, discount_percentage: percentage, max_value: cap } = benefit;
  if ([value, percentage].some((number) => number != null && !integer(number))) return null;
  if (cap != null && !integer(cap)) return null;
  if (kind === "AMOUNT" && integer(value) && value > 0 && !(percentage > 0)) return Math.min(amount, value, cap ?? amount);
  if (kind === "PERCENT" && integer(percentage) && percentage > 0 && percentage <= 100 && !(value > 0) && integer(cap)) {
    return Math.min(amount, Math.floor(Number(BigInt(amount) * BigInt(percentage) / 100n)), cap);
  }
  return null;
}
__name(discountAmount, "discountAmount");

// lib/coupon-basket-optimizer.mjs
var BASKETS = [1e5, 3e5, 5e5, 1e6];
var PLATFORMS = ["shopee", "tiktokshop", "lazada", "tiki", "cellphones"];
function refreshBasketTable(table, shelves) {
  const available = new Map(PLATFORMS.map((platform) => [platform, new Set((shelves.find((shelf) => shelf.id === "vouchers-" + platform)?.items ?? []).filter((item) => item.status === "AVAILABLE").map((item) => item.id))]));
  return Object.fromEntries(BASKETS.map((amount) => [amount, Object.fromEntries(PLATFORMS.map((platform) => {
    const cell = table[amount][platform];
    const ranked = [{ couponId: cell.couponId, discount_vnd: cell.discount_vnd }, ...cell.backupCoupons].filter((entry) => available.get(platform).has(entry.couponId));
    const best = ranked[0];
    return [platform, {
      couponId: best?.couponId ?? null,
      discount_vnd: best?.discount_vnd ?? 0,
      backupCoupons: ranked.slice(1),
      paymentPromo: best?.couponId === cell.couponId && cell.paymentPromo && available.get(platform).has(cell.paymentPromo.couponId) ? cell.paymentPromo : null,
      reason: best ? cell.reason : "Ch\u01B0a c\xF3 m\xE3 \u0111\u1EE7 \u0111i\u1EC1u ki\u1EC7n \u0111\xE3 x\xE1c minh cho gi\u1ECF n\xE0y."
    }];
  }))]));
}
__name(refreshBasketTable, "refreshBasketTable");

// lib/editorial-ledger-hours.mjs
var DAY = 864e5;
var MINUTE = 6e4;
var OFFSET = 7 * 36e5;
var clock = /* @__PURE__ */ __name((text, end = false) => typeof text === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text) ? Number(text.slice(0, 2)) * 60 + Number(text.slice(3)) : end && text === "24:00" ? 1440 : NaN, "clock");
var dateKey = /* @__PURE__ */ __name((time2) => new Date(time2 + OFFSET).toISOString().slice(0, 10), "dateKey");
function validateHours(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !value.week || typeof value.week !== "object" || Array.isArray(value.week) || Object.keys(value).some((k) => !["week", "exceptions"].includes(k)) || Object.keys(value.week).length !== 7 || ![0, 1, 2, 3, 4, 5, 6].every((day) => Object.hasOwn(value.week, day))) return false;
  if (value.exceptions !== void 0 && (!value.exceptions || typeof value.exceptions !== "object" || Array.isArray(value.exceptions))) return false;
  for (const [date2] of Object.entries(value.exceptions ?? {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date2) || !Number.isFinite(Date.parse(date2)) || new Date(date2).toISOString().slice(0, 10) !== date2) return false;
  }
  for (const intervals of [...Object.values(value.week), ...Object.values(value.exceptions ?? {})]) {
    if (!Array.isArray(intervals)) return false;
    for (const pair of intervals) {
      if (!Array.isArray(pair) || pair.length !== 2 || !Number.isFinite(clock(pair[0])) || !Number.isFinite(clock(pair[1], true)) || clock(pair[0]) === clock(pair[1], true)) return false;
    }
  }
  return true;
}
__name(validateHours, "validateHours");
function evaluateHours(value, now) {
  if (!Number.isFinite(now) || !validateHours(value)) throw Error("HOURS_INVALID");
  const local = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((p) => [p.type, p.value]));
  const midnight = Date.parse(`${local.year}-${local.month}-${local.day}T00:00:00+07:00`);
  const spans = [];
  for (let delta = -1; delta <= 32; delta++) {
    const startDay = midnight + delta * DAY, key = dateKey(startDay), weekday = new Date(startDay + OFFSET).getUTCDay();
    for (const [open2, close] of value.exceptions?.[key] ?? value.week[weekday]) {
      const start = startDay + clock(open2) * MINUTE;
      let end = startDay + (clock(close, true) + (clock(close, true) < clock(open2) ? 1440 : 0)) * MINUTE;
      if (value.exceptions?.[dateKey(startDay + DAY)]?.length === 0) end = Math.min(end, startDay + DAY);
      spans.push({ start, end });
    }
  }
  spans.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  const active = merged.find((span) => span.start <= now && now < span.end);
  return {
    timeZone: "Asia/Ho_Chi_Minh",
    openNow: Boolean(active),
    openLate: merged.some((span) => span.end > midnight + 21 * 60 * MINUTE && span.start < midnight + DAY),
    closeAt: active && active.end < midnight + 33 * DAY ? new Date(active.end).toISOString() : null
  };
}
__name(evaluateHours, "evaluateHours");

// lib/recurring-events.mjs
var DAY2 = 864e5;
var OFFSET2 = 7 * 36e5;
var plain2 = /* @__PURE__ */ __name((value) => typeof value === "string" && value.trim().length > 0 && !/[<>\u0000-\u001f]/.test(value), "plain");
function httpsSource(value, fixtureOnly = false) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash && url.hostname.includes(".") && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(url.hostname) && (fixtureOnly || !/(?:^|\.)(?:invalid|test|example|example\.com|example\.net|localhost)$/.test(url.hostname));
  } catch {
    return false;
  }
}
__name(httpsSource, "httpsSource");
var localDate = /* @__PURE__ */ __name((now) => new Date(now + OFFSET2).toISOString().slice(0, 10), "localDate");
function evidenceValid(row, now, ttl, fixtureOnly = false) {
  const verified = sourceTime(row?.verified_at), expires = sourceTime(row?.expires_at);
  return row?.status === "verified" && plain2(row.verified_by) && httpsSource(row.source_url, fixtureOnly) && ["official_site", "partner_email", "gov_portal"].includes(row.source_type) && verified <= now && now < Math.min(expires, verified + ttl) && expires > verified && (fixtureOnly || row.fixtureOnly !== true);
}
__name(evidenceValid, "evidenceValid");

// lib/entertainment-links.mjs
function entertainmentAction(destination, { links = [], now = Date.now(), fixtureOnly = false, config = campaign_permissions_default } = {}) {
  const missing = /* @__PURE__ */ __name((reason) => ({ href: null, affiliate_status: reason, needs_affiliate: true }), "missing");
  if (!httpsSource(destination, fixtureOnly)) return missing("DESTINATION_MISSING_OR_INVALID");
  const entries = links.filter((entry2) => entry2?.destination_url === destination);
  if (entries.length !== 1) return missing(entries.length ? "AMBIGUOUS_GO_BINDING" : "MISSING_AFFILIATE");
  const entry = entries[0], report = entry.redirect_report, at = sourceTime(report?.checked_at);
  if (!/^\/go\/[A-Za-z0-9_-]+$/.test(entry.goPath) || links.filter((link) => link.goPath === entry.goPath).length !== 1 || entry.status !== "verified" || !fixtureOnly && (entry.fixtureOnly === true || report?.fixtureOnly !== false) || !fixtureOnly && report?.mode !== "HOST") return missing("UNVERIFIED_GO_BINDING");
  if (guardRecord({
    platform: entry.platform,
    product_url: destination,
    aff_link: entry.aff_link,
    affiliateEvidence: entry.affiliateEvidence
  }, { now, config }).status !== "AVAILABLE") return missing("AFFILIATE_OWNERSHIP_OR_CAMPAIGN_INVALID");
  if (report?.schema !== "jayt-redirect-evidence-v1" || report.channel !== entry.platform || !Number.isFinite(at) || at > now || now - at >= 7 * DAY2 || !Array.isArray(report.results) || report.results.length !== 1 || report.results[0].source_url !== destination || report.results[0].start_url !== entry.aff_link || !redirectResultPass(report.results[0], entry.platform, config)) return missing("FINAL_TRACKING_NOT_WITNESSED");
  return { href: entry.goPath, affiliate_status: "VERIFIED_CAPTURE", needs_affiliate: false };
}
__name(entertainmentAction, "entertainmentAction");

// lib/image-picker.mjs
import { createHash } from "node:crypto";
var finite = /* @__PURE__ */ __name((value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max, "finite");
var https4 = /* @__PURE__ */ __name((value) => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.hash ? u : null;
  } catch {
    return null;
  }
}, "https");
function scoreImage(image, measurement = null) {
  const entry = typeof image === "string" ? { url: image } : { ...image };
  const metadata = entry.metadata ?? entry;
  const m = measurement ?? metadata, reasons = [];
  let score = 40;
  const width = finite(m.width, 1, 1e5) ? m.width : null, height = finite(m.height, 1, 1e5) ? m.height : null;
  if (width && height) {
    const side = Math.min(width, height), ratio = width / height;
    score += side >= 800 ? 25 : side >= 480 ? 20 : side >= 320 ? 10 : -35;
    if (side < 320) reasons.push("LOW_RESOLUTION");
    score += ratio >= 0.75 && ratio <= 1.34 ? 12 : ratio >= 0.5 && ratio <= 2 ? 0 : -25;
    if (ratio < 0.5 || ratio > 2) reasons.push("EXTREME_ASPECT_RATIO");
  } else reasons.push("DIMENSIONS_UNKNOWN");
  if (finite(m.byteLength, 1, 5e7)) {
    score += m.byteLength < 4096 ? -8 : m.byteLength > 3e6 ? -6 : 3;
    if (m.byteLength < 4096) reasons.push("VERY_SMALL_FILE");
  }
  if (finite(m.whiteRatio, 0, 1)) score += m.whiteRatio >= 0.98 ? -30 : m.whiteRatio >= 0.25 && m.whiteRatio <= 0.92 ? 8 : 0;
  if (finite(m.topBandRatio, 0, 1) && m.topBandRatio >= 0.035) {
    score -= 75;
    reasons.push("TOP_BAND_SUSPECT");
  }
  if (entry.error) {
    score = -Infinity;
    reasons.push(entry.error);
  }
  if (!https4(entry.url)) {
    score = -Infinity;
    reasons.push("IMAGE_URL_INVALID");
  }
  const measured = measurement?.measurement === "LOCAL_PIXELS";
  return {
    url: entry.url,
    score: Number.isFinite(score) ? score : null,
    eligible: Number.isFinite(score),
    reasons,
    measurement: measured ? "LOCAL_PIXELS" : "FEED_METADATA",
    width,
    height,
    byteLength: finite(m.byteLength, 1, 5e7) ? m.byteLength : null,
    whiteRatio: finite(m.whiteRatio, 0, 1) ? m.whiteRatio : null,
    topBandRatio: finite(m.topBandRatio, 0, 1) ? m.topBandRatio : null,
    contentHash: measured ? m.contentHash : null,
    perceptualHash: measured ? m.perceptualHash : null
  };
}
__name(scoreImage, "scoreImage");
function rankImages(images, { measurements = /* @__PURE__ */ new Map() } = {}) {
  if (!Array.isArray(images) || images.length > 20) throw Error("IMAGE_ARRAY_INVALID");
  const candidates = images.map((image, index) => ({ ...scoreImage(image, measurements.get(typeof image === "string" ? image : image?.url)), index }));
  candidates.sort((a, b) => Number(b.eligible) - Number(a.eligible) || (b.score ?? -Infinity) - (a.score ?? -Infinity) || a.index - b.index);
  return { selected: candidates.find((c) => c.eligible) ?? null, candidates };
}
__name(rankImages, "rankImages");
function pickCinemaPoster(movieId, registry, { now = Date.now(), fixtureOnly = false } = {}) {
  if (!movieId || registry?.schema !== "jayt-image-registry-v1" || !Array.isArray(registry.images)) return null;
  const entries = registry.images.filter((image) => image.kind === "movie-poster" && image.subjectId === movieId && image.aiGenerated === false && image.permission === "WRITTEN_PERMISSION" && image.publication === (fixtureOnly ? "HELD_FIXTURE" : "READY") && (fixtureOnly || image.fixtureOnly !== true) && https4(image.url) && https4(image.sourceUrl) && https4(image.rights?.evidenceUrl) && image.rights?.status === "APPROVED" && image.rights.subjectId === movieId && image.rights.reviewedBy?.trim() && sourceTime(image.rights.reviewedAt) <= now && sourceTime(image.rights.expiresAt) > now && sourceTime(image.observedAt) <= now && now - sourceTime(image.observedAt) < 30 * 864e5 && typeof image.id === "string" && image.id.trim() && registry.images.filter((other) => other.id === image.id).length === 1);
  const batches = [];
  for (let offset = 0; offset < entries.length; offset += 20) {
    const picked2 = rankImages(entries.slice(offset, offset + 20)).selected;
    if (picked2) batches.push({ ...picked2, index: picked2.index + offset });
  }
  const picked = batches.sort((a, b) => b.score - a.score || a.index - b.index)[0];
  if (!picked || picked.reasons.some((reason) => ["LOW_RESOLUTION", "EXTREME_ASPECT_RATIO", "TOP_BAND_SUSPECT", "DIMENSIONS_UNKNOWN"].includes(reason))) return null;
  return entries[picked.index];
}
__name(pickCinemaPoster, "pickCinemaPoster");

// lib/cinema-films.mjs
var AGE_ORDER = ["P", "K", "T13", "T16", "T18", "C"];
function cinemaFields(row, { now = Date.now(), imageRegistry, ledger, fixtureOnly = false } = {}) {
  const rating = row.age_rating ?? row.rating_age;
  const times = (Array.isArray(row.showtimes) ? row.showtimes : row.nextShowtimes ?? []).filter((time2) => sourceTime(time2) >= now && localDate(sourceTime(time2)) === localDate(now)).sort((a, b) => sourceTime(a) - sourceTime(b));
  const poster = pickCinemaPoster(row.movie_id ?? row.movie ?? row.title, imageRegistry, { now, fixtureOnly });
  const prices = (ledger?.records ?? []).filter((price3) => price3.type === "cinema_price" && price3.venue_id === row.cinema_id && (!row.ticket_field || price3.field === row.ticket_field) && /^ticket:[a-z0-9_-]+$/.test(price3.field) && price3.unit === "VND/ticket" && Number.isSafeInteger(price3.value) && price3.value >= 1e4 && price3.value <= 1e6 && evidenceValid(price3, now, 7 * 864e5, fixtureOnly));
  const price2 = prices.length === 1 ? prices[0] : null;
  return {
    ...AGE_ORDER.includes(rating) ? { rating_age: rating } : {},
    nextShowtimes: times,
    ...times.length ? { next_showtime: times[0] } : {},
    spotlight: times.length > 0 && AGE_ORDER.indexOf(rating) >= 0 && AGE_ORDER.indexOf(rating) < 4,
    ...poster ? { poster: poster.url, posterSource: {
      registryId: poster.id,
      checkedAt: poster.observedAt,
      expiresAt: new Date(Math.min(Date.parse(poster.rights.expiresAt), Date.parse(poster.observedAt) + 30 * 864e5)).toISOString()
    } } : {},
    ...price2 ? { ticket_price: price2.value, ticketPriceSource: {
      label: new URL(price2.source_url).hostname,
      ticketField: price2.field,
      checkedAt: price2.verified_at,
      expiresAt: price2.expires_at
    } } : {}
  };
}
__name(cinemaFields, "cinemaFields");
function orderCinemaFilms(items) {
  const age = /* @__PURE__ */ __name((item) => AGE_ORDER.includes(item.rating_age) ? AGE_ORDER.indexOf(item.rating_age) : AGE_ORDER.length, "age");
  return [...items].sort((a, b) => age(a) - age(b) || (sourceTime(a.next_showtime) || Infinity) - (sourceTime(b.next_showtime) || Infinity));
}
__name(orderCinemaFilms, "orderCinemaFilms");

// lib/copy-bank.mjs
var LEAD_BANK = Object.freeze({
  neutral: ["Gh\xE9 {block} \u0111\u1EC3 ch\u1ECDn v\u1EEBa ng\xE2n s\xE1ch.", "C\xE2n nh\u1EAFc l\u1EF1a ch\u1ECDn t\u1EEB {block}.", "D\xE0nh ch\xFAt th\u1EDDi gian xem {block}.", "Ch\u1ECDn \u0111\xE1ng ti\u1EC1n c\xF9ng {block}.", "Xem {block} tr\u01B0\u1EDBc khi ch\u1ECDn."],
  morning: ["Bu\u1ED5i s\xE1ng, ch\u1ECDn {block} v\u1EEBa t\xFAi ti\u1EC1n.", "M\u1EDF ng\xE0y m\u1EDBi v\u1EDBi {block}.", "S\xE1ng nay, gh\xE9 {block} tr\u01B0\u1EDBc khi ch\u1ECDn.", "C\xE2n ng\xE2n s\xE1ch bu\u1ED5i s\xE1ng c\xF9ng {block}.", "B\u1EAFt \u0111\u1EA7u ng\xE0y v\u1EDBi {block} \u0111\xE1ng c\xE2n nh\u1EAFc."],
  noon: ["Ngh\u1EC9 tr\u01B0a, gh\xE9 {block}.", "Bu\u1ED5i tr\u01B0a, ch\u1ECDn nhanh t\u1EEB {block}.", "Tranh th\u1EE7 gi\u1EDD tr\u01B0a xem {block}.", "Gi\u1EEFa ng\xE0y, c\xE2n ti\u1EC1n c\xF9ng {block}.", "M\u1ED9t ch\xFAt gi\u1EDD tr\u01B0a d\xE0nh cho {block}."],
  afternoon: ["Chi\u1EC1u nay, gh\xE9 {block}.", "Bu\u1ED5i chi\u1EC1u, c\xE2n nh\u1EAFc {block}.", "D\xE0nh ch\xFAt gi\u1EDD chi\u1EC1u xem {block}.", "Ch\u1ECDn v\u1EEBa t\xFAi ti\u1EC1n chi\u1EC1u nay c\xF9ng {block}.", "Tr\u01B0\u1EDBc khi h\u1EBFt bu\u1ED5i chi\u1EC1u, xem {block}."],
  evening: ["T\u1ED1i nay, gh\xE9 {block}.", "Bu\u1ED5i t\u1ED1i, thong th\u1EA3 ch\u1ECDn {block}.", "Cu\u1ED1i ng\xE0y, c\xE2n ti\u1EC1n c\xF9ng {block}.", "D\xE0nh ch\xFAt bu\u1ED5i t\u1ED1i xem {block}.", "Ch\u1ECDn cho bu\u1ED5i t\u1ED1i t\u1EEB {block}."],
  lateNight: ["Gi\u1EDD khuya, thong th\u1EA3 xem {block}.", "\u0110\xEAm mu\u1ED9n, c\xE2n nh\u1EAFc {block}.", "Khuya r\u1ED3i, ch\u1ECDn v\u1EEBa ng\xE2n s\xE1ch c\xF9ng {block}.", "M\u1ED9t ch\xFAt gi\u1EDD \u0111\xEAm d\xE0nh cho {block}.", "Tr\u01B0\u1EDBc khi ngh\u1EC9, gh\xE9 {block}."],
  weekday: ["Ng\xE0y trong tu\u1EA7n, ch\u1ECDn {block} v\u1EEBa ng\xE2n s\xE1ch.", "C\xE2n ti\u1EC1n cho ng\xE0y th\u01B0\u1EDDng c\xF9ng {block}.", "Gh\xE9 {block} cho l\u1EF1a ch\u1ECDn h\xF4m nay.", "Ng\xE0y th\u01B0\u1EDDng, d\xE0nh ch\xFAt th\u1EDDi gian xem {block}.", "Ch\u1ECDn \u0111\xE1ng ti\u1EC1n h\xF4m nay t\u1EEB {block}."],
  weekend: ["Cu\u1ED1i tu\u1EA7n, gh\xE9 {block}.", "Ch\u1ECDn cho cu\u1ED1i tu\u1EA7n t\u1EEB {block}.", "Thong th\u1EA3 cu\u1ED1i tu\u1EA7n c\xF9ng {block}.", "C\xE2n ng\xE2n s\xE1ch cu\u1ED1i tu\u1EA7n v\u1EDBi {block}.", "D\xE0nh ch\xFAt cu\u1ED1i tu\u1EA7n xem {block}."],
  "11.11": ["Gh\xE9 {block} trong l\u1ECBch sale {event} \u0111\xE3 ki\u1EC3m.", "L\u1ECBch {event} \u0111ang di\u1EC5n ra: xem {block}.", "Ch\u1ECDn t\u1EEB {block} trong d\u1ECBp {event}.", "C\xE2n ti\u1EC1n d\u1ECBp {event} c\xF9ng {block}.", "Theo l\u1ECBch sale {event}, gh\xE9 {block}."],
  "12.12": ["Gh\xE9 {block} trong l\u1ECBch sale {event} \u0111\xE3 ki\u1EC3m.", "L\u1ECBch {event} \u0111ang di\u1EC5n ra: xem {block}.", "Ch\u1ECDn t\u1EEB {block} trong d\u1ECBp {event}.", "C\xE2n ti\u1EC1n d\u1ECBp {event} c\xF9ng {block}.", "Theo l\u1ECBch sale {event}, gh\xE9 {block}."],
  tet: ["Gh\xE9 {block} trong l\u1ECBch {event} \u0111\xE3 ki\u1EC3m.", "D\u1ECBp {event}, c\xE2n nh\u1EAFc {block}.", "Ch\u1ECDn cho {event} t\u1EEB {block}.", "C\xE2n ng\xE2n s\xE1ch d\u1ECBp {event} c\xF9ng {block}.", "Theo l\u1ECBch {event}, xem {block}."]
});
var TIP_BANK = Object.freeze({
  basket: ["Gi\u1ECF {basket} t\u1EA1i {platform}: m\xE3 {code} b\u1EDBt {saving}, ti\u1EC1n h\xE0ng c\xF2n {remaining}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n.", "T\u1EA1i {platform}, gi\u1ECF {basket} d\xF9ng {code} c\xF2n {remaining} ti\u1EC1n h\xE0ng, b\u1EDBt {saving}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n.", "V\u1EDBi {basket} ti\u1EC1n h\xE0ng t\u1EA1i {platform}, m\xE3 {code} gi\u1EA3m {saving}: c\xF2n {remaining}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n.", "M\xE3 {code} t\u1EA1i {platform}: gi\u1ECF {basket} c\xF2n {remaining} ti\u1EC1n h\xE0ng sau gi\u1EA3m {saving}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n.", "C\xE2n gi\u1ECF {basket} t\u1EA1i {platform}: d\xF9ng {code}, b\u1EDBt {saving}, c\xF2n {remaining} ti\u1EC1n h\xE0ng, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n."],
  stack: ["V\u1EDBi s\u1EA3n ph\u1EA9m {title} t\u1EA1i {platform}, ti\u1EC1n h\xE0ng {basket}: m\xE3 {code} c\xF9ng {payment} b\u1EDBt {saving}, c\xF2n {remaining}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n. Xem \u0111i\u1EC1u ki\u1EC7n.", "S\u1EA3n ph\u1EA9m {title} t\u1EA1i {platform}: d\xF9ng {code} v\xE0 {payment} cho ti\u1EC1n h\xE0ng {basket}, c\xF2n {remaining} sau gi\u1EA3m {saving}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n. Xem \u0111i\u1EC1u ki\u1EC7n.", "M\xE3 {code} c\u1ED9ng \u01B0u \u0111\xE3i {payment} cho s\u1EA3n ph\u1EA9m {title} t\u1EA1i {platform}: ti\u1EC1n h\xE0ng {basket} c\xF2n {remaining}, b\u1EDBt {saving}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n. Xem \u0111i\u1EC1u ki\u1EC7n.", "C\xE2n ti\u1EC1n h\xE0ng {basket} cho s\u1EA3n ph\u1EA9m {title} t\u1EA1i {platform}: {code} c\xF9ng {payment} gi\u1EA3m {saving}, c\xF2n {remaining}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n. Xem \u0111i\u1EC1u ki\u1EC7n.", "D\xF9ng {code} v\u1EDBi {payment} cho s\u1EA3n ph\u1EA9m {title} t\u1EA1i {platform}, ti\u1EC1n h\xE0ng {basket}: gi\u1EA3m {saving}, c\xF2n {remaining}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n. Xem \u0111i\u1EC1u ki\u1EC7n."],
  deal: ["Trong c\xE1c deal \u0111\xE3 ki\u1EC3m h\xF4m nay, {title} gi\u1EA3m s\xE2u nh\u1EA5t: {percent}% so v\u1EDBi gi\xE1 ni\xEAm y\u1EBFt ngu\u1ED3n, c\xF2n {price}.", "{title} c\xF2n {price}, b\u1EDBt {percent}% so v\u1EDBi gi\xE1 ni\xEAm y\u1EBFt ngu\u1ED3n; m\u1EE9c gi\u1EA3m s\xE2u nh\u1EA5t trong c\xE1c deal \u0111\xE3 ki\u1EC3m h\xF4m nay.", "Deal gi\u1EA3m s\xE2u nh\u1EA5t trong c\xE1c deal \u0111\xE3 ki\u1EC3m h\xF4m nay: {title}, c\xF2n {price}, b\u1EDBt {percent}% so v\u1EDBi gi\xE1 ni\xEAm y\u1EBFt ngu\u1ED3n.", "C\xE2n nh\u1EAFc {title} \u1EDF m\u1EE9c {price}: gi\u1EA3m {percent}% so v\u1EDBi gi\xE1 ni\xEAm y\u1EBFt ngu\u1ED3n, s\xE2u nh\u1EA5t trong c\xE1c deal \u0111\xE3 ki\u1EC3m h\xF4m nay.", "H\xF4m nay, trong c\xE1c deal \u0111\xE3 ki\u1EC3m, {title} c\xF3 m\u1EE9c gi\u1EA3m s\xE2u nh\u1EA5t: {percent}% so v\u1EDBi gi\xE1 ni\xEAm y\u1EBFt ngu\u1ED3n, gi\xE1 {price}."],
  freeship: ["M\xE3 {code} t\u1EA1i {platform} h\u1ED7 tr\u1EE3 ph\xED v\u1EADn chuy\u1EC3n t\u1ED1i \u0111a {cap}, \u0111\u01A1n t\u1EEB {minimum}. Xem \u0111i\u1EC1u ki\u1EC7n.", "\u0110\u01A1n t\u1EEB {minimum} t\u1EA1i {platform}: m\xE3 {code} h\u1ED7 tr\u1EE3 ph\xED v\u1EADn chuy\u1EC3n t\u1ED1i \u0111a {cap}. Xem \u0111i\u1EC1u ki\u1EC7n.", "C\xE2n ph\xED v\u1EADn chuy\u1EC3n t\u1EA1i {platform}: m\xE3 {code} h\u1ED7 tr\u1EE3 t\u1ED1i \u0111a {cap} cho \u0111\u01A1n t\u1EEB {minimum}. Xem \u0111i\u1EC1u ki\u1EC7n.", "V\u1EDBi \u0111\u01A1n t\u1EEB {minimum}, m\xE3 {code} t\u1EA1i {platform} h\u1ED7 tr\u1EE3 t\u1ED1i \u0111a {cap} ph\xED v\u1EADn chuy\u1EC3n. Xem \u0111i\u1EC1u ki\u1EC7n.", "T\u1EA1i {platform}, xem m\xE3 {code}: h\u1ED7 tr\u1EE3 ph\xED v\u1EADn chuy\u1EC3n t\u1ED1i \u0111a {cap}, \u0111\u01A1n t\u1EEB {minimum}. Xem \u0111i\u1EC1u ki\u1EC7n."],
  sale: ["L\u1ECBch {event} t\u1EA1i {platform} \u0111ang di\u1EC5n ra, \u0111\xE3 ki\u1EC3m ngu\u1ED3n s\xE0n.", "{platform} \u0111ang trong l\u1ECBch {event} \u0111\xE3 ki\u1EC3m.", "Gh\xE9 {platform} theo l\u1ECBch {event} \u0111ang di\u1EC5n ra.", "D\u1ECBp {event} t\u1EA1i {platform}: xem \u0111i\u1EC1u ki\u1EC7n t\u1EEB ngu\u1ED3n \u0111\xE3 ki\u1EC3m.", "Theo l\u1ECBch \u0111\xE3 ki\u1EC3m, {event} t\u1EA1i {platform} \u0111ang di\u1EC5n ra."]
});
var SWIPE_BANK = Object.freeze({
  title: ["{title}"],
  price: ["Ti\u1EC1n h\xE0ng {price}, ch\u01B0a g\u1ED3m ph\xED v\u1EADn chuy\u1EC3n."],
  venuePrice: ["Gi\xE1 ngu\u1ED3n {price}. Xem \u0111i\u1EC1u ki\u1EC7n."],
  source: ["Ngu\u1ED3n: {label}."]
});
var templateBank = /* @__PURE__ */ __name((key) => key.startsWith("swipe:") ? SWIPE_BANK[key.slice(6)] : key.startsWith("lead:") ? LEAD_BANK[key.slice(5)] : TIP_BANK[key], "templateBank");
function renderCopy(template, variant, values) {
  const pattern = templateBank(template)?.[variant];
  if (!pattern || !values || typeof values !== "object") return null;
  const keys = [...pattern.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  if (keys.some((key) => typeof values[key] !== "string" || !values[key]) || Object.keys(values).some((key) => !keys.includes(key))) return null;
  return pattern.replace(/\{(\w+)\}/g, (_, key) => values[key]);
}
__name(renderCopy, "renderCopy");
var COPY_BANK_STATS = Object.freeze({
  leadSituations: Object.keys(LEAD_BANK).length,
  leadTemplates: Object.values(LEAD_BANK).reduce((n, bank) => n + bank.length, 0),
  tipSituations: Object.keys(TIP_BANK).length,
  tipTemplates: Object.values(TIP_BANK).reduce((n, bank) => n + bank.length, 0)
});

// lib/post-click-retention.mjs
var DAY3 = 864e5;
var price = /* @__PURE__ */ __name((value) => Number.isSafeInteger(value) && value >= 0, "price");
var time = /* @__PURE__ */ __name((value) => {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) && parsed >= -864e13 && parsed <= 864e13 - 7 * 36e5 ? parsed : NaN;
}, "time");
var money = /* @__PURE__ */ __name((value) => new Intl.NumberFormat("vi-VN").format(value) + "\u0111", "money");
var monthAt = /* @__PURE__ */ __name((now) => new Date(now + 7 * 36e5).toISOString().slice(0, 7), "monthAt");
var go = /* @__PURE__ */ __name((value) => typeof value === "string" && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(value), "go");
var list = /* @__PURE__ */ __name((value) => Array.isArray(value) ? value : [], "list");
function currentRows(snapshot, now) {
  if (!Number.isFinite(now) || snapshot?.schema !== "site-snapshot-v1" || !Array.isArray(snapshot.shelves) || !(time(snapshot.generatedAt) <= now)) return [];
  const rows = snapshot.shelves.flatMap((shelf) => list(shelf?.items));
  return rows.filter((row) => row && typeof row.id === "string" && typeof row.platform === "string" && rows.filter((other) => other?.id === row.id).every((other) => ["platform", "goPath", "priceVnd", "code", "personalization", "source", "expiresAt"].every((key) => JSON.stringify(other[key]) === JSON.stringify(row[key]))) && row.status === "AVAILABLE" && go(row.goPath) && row.source?.goPath === row.goPath && copyGate(row.source?.label) && time(row.source.checkedAt) <= time(snapshot.generatedAt) && time(row.expiresAt) > now && time(row.expiresAt) - time(row.source.checkedAt) <= 3 * DAY3);
}
__name(currentRows, "currentRows");
function offerFor(product, rows) {
  if (!product || product.code || !price(product.priceVnd) || !product.priceVnd) return null;
  let saving = 0, coupon = null;
  for (const row of rows) {
    const voucher = row.personalization?.voucher;
    if (!row.code || row.platform !== product.platform || !Array.isArray(row.personalization?.applicableItemIds) || !row.personalization.applicableItemIds.includes(product.id) || voucher?.scope !== "item" || voucher.minPeople !== 1 || !price(voucher.minSpendVnd) || product.priceVnd < voucher.minSpendVnd || !price(voucher.value) || !voucher.value) continue;
    let discount = 0;
    if (voucher.kind === "fixed") discount = voucher.value;
    if (voucher.kind === "percent" && voucher.value <= 100 && price(voucher.maxDiscountVnd) && voucher.maxDiscountVnd > 0)
      discount = Math.min(Number(BigInt(product.priceVnd) * BigInt(voucher.value) / 100n), voucher.maxDiscountVnd);
    discount = Math.min(discount, product.priceVnd);
    if (discount > saving && discount < product.priceVnd) {
      saving = discount;
      coupon = row;
    }
  }
  return { finalPrice: product.priceVnd - saving, coupon };
}
__name(offerFor, "offerFor");
function normalizeClickHistory(history, { now = Date.now() } = {}) {
  now = time(now);
  if (!Number.isFinite(now)) return [];
  return list(history).filter((row) => row && typeof row.itemId === "string" && typeof row.platform === "string" && go(row.goPath) && copyGate(row.sourceLabel) && price(row.finalPrice) && row.finalPrice > 0 && time(row.clickedAt) <= now && time(row.clickedAt) > now - 30 * DAY3 && time(row.checkedAt) <= time(row.clickedAt) && time(row.checkedAt) > time(row.clickedAt) - 3 * DAY3).sort((a, b) => time(b.clickedAt) - time(a.clickedAt)).slice(0, 50).map((row) => ({
    itemId: row.itemId,
    platform: row.platform,
    goPath: row.goPath,
    sourceLabel: row.sourceLabel,
    finalPrice: row.finalPrice,
    clickedAt: new Date(time(row.clickedAt)).toISOString(),
    checkedAt: new Date(time(row.checkedAt)).toISOString()
  }));
}
__name(normalizeClickHistory, "normalizeClickHistory");
function detectPostClickBetterDeal(localClickHistory, currentSnapshot2, { now = Date.now() } = {}) {
  now = time(now);
  const rows = currentRows(currentSnapshot2, now), seen = /* @__PURE__ */ new Set(), alerts = [];
  for (const click of normalizeClickHistory(localClickHistory, { now })) {
    if (now - time(click.clickedAt) > 3 * DAY3) continue;
    const key = click.platform + ":" + click.itemId;
    if (seen.has(key)) continue;
    seen.add(key);
    const product = rows.find((row) => row.id === click.itemId && row.platform === click.platform && row.source.label === click.sourceLabel && !row.code);
    const offer = offerFor(product, rows);
    if (!offer || !(time(currentSnapshot2.generatedAt) > time(click.clickedAt)) || !(Math.max(time(product.source.checkedAt), offer.coupon ? time(offer.coupon.source.checkedAt) : 0) > time(click.clickedAt))) continue;
    const differenceVnd = click.finalPrice - offer.finalPrice;
    if (differenceVnd <= 0 || differenceVnd < 2e4 && BigInt(differenceVnd) * 100n < BigInt(click.finalPrice) * 8n) continue;
    const evidence = [product, offer.coupon].filter(Boolean);
    alerts.push({
      itemId: product.id,
      platform: product.platform,
      previousFinalPrice: click.finalPrice,
      finalPrice: offer.finalPrice,
      differenceVnd,
      couponId: offer.coupon?.id ?? null,
      goPath: product.goPath,
      couponGoPath: offer.coupon?.goPath ?? null,
      sourceGoPath: product.source.goPath,
      sourceLabel: product.source.label,
      checkedAt: new Date(Math.min(...evidence.map((row) => time(row.source.checkedAt)))).toISOString(),
      expiresAt: new Date(Math.min(...evidence.map((row) => time(row.expiresAt)), time(click.clickedAt) + 3 * DAY3)).toISOString(),
      label: "ti\u1EC1m n\u0103ng",
      text: `M\xF3n b\u1EA1n v\u1EEBa b\u1EA5m c\xF3 gi\xE1 ti\u1EC1n h\xE0ng \u01B0\u1EDBc t\xEDnh ${money(offer.finalPrice)}, gi\u1EA3m ti\u1EC1m n\u0103ng ${money(differenceVnd)}. Xem \u0111i\u1EC1u ki\u1EC7n m\xE3 v\xE0 ph\xED v\u1EADn chuy\u1EC3n.`
    });
  }
  return alerts;
}
__name(detectPostClickBetterDeal, "detectPostClickBetterDeal");
function lookups(state, now) {
  const seen = /* @__PURE__ */ new Set();
  return list(state?.lookups).filter((row) => {
    if (!row || typeof row.itemId !== "string" || typeof row.platform !== "string" || !["N\xEAn \u0111\u1EE3i", null].includes(row.decision) || !go(row.goPath) || !(time(row.checkedAt) <= time(row.occurredAt) && time(row.occurredAt) <= now) || time(row.occurredAt) - time(row.checkedAt) > 3 * DAY3 || monthAt(time(row.occurredAt)) !== monthAt(now)) return false;
    const key = row.platform + ":" + row.itemId + ":" + row.checkedAt;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((row) => ({
    itemId: row.itemId,
    platform: row.platform,
    goPath: row.goPath,
    checkedAt: row.checkedAt,
    occurredAt: row.occurredAt,
    decision: row.decision
  }));
}
__name(lookups, "lookups");
function buildMonthlySmartRecap(localState, currentSnapshot2, { now = Date.now(), savingsUnits = [] } = {}) {
  now = time(now);
  if (!Number.isFinite(now)) now = Date.now();
  const visits = lookups(localState, now), seen = /* @__PURE__ */ new Set();
  let totalPotentialVnd = 0;
  for (const entry of list(localState?.entries)) {
    if (!entry || typeof entry.couponId !== "string" || typeof entry.eventId !== "string" || entry.label !== "ti\u1EC1m n\u0103ng" || !price(entry.potentialVnd) || !(time(entry.occurredAt) <= now) || monthAt(time(entry.occurredAt)) !== monthAt(now) || seen.has(entry.couponId) || seen.has("event:" + entry.eventId) || !price(totalPotentialVnd + entry.potentialVnd)) continue;
    seen.add(entry.couponId);
    seen.add("event:" + entry.eventId);
    totalPotentialVnd += entry.potentialVnd;
  }
  const unit = list(savingsUnits).find((row) => row?.approved === true && copyGate(row.label) && row.label.length <= 40 && copyGate(row.source_label) && price(row.priceVnd) && row.priceVnd > 0 && /^https:\/\//.test(row.source_url) && time(row.observed_at) <= now && now - time(row.observed_at) < 7 * DAY3 && time(row.expires_at) > now && totalPotentialVnd >= row.priceVnd && totalPotentialVnd < 6 * row.priceVnd);
  const lookedUpCount = new Set(visits.map((row) => row.platform + ":" + row.itemId)).size;
  const waitAdviceCount = visits.filter((row) => row.decision === "N\xEAn \u0111\u1EE3i").length;
  const equivalent = unit ? {
    count: Math.floor(totalPotentialVnd / unit.priceVnd),
    label: unit.label,
    sourceLabel: unit.source_label,
    checkedAt: unit.observed_at,
    expiresAt: unit.expires_at,
    text: `\u01AF\u1EDBc t\xEDnh kho\u1EA3ng ${Math.floor(totalPotentialVnd / unit.priceVnd)} ${unit.label} t\u1EEB ti\u1EBFt ki\u1EC7m ti\u1EC1m n\u0103ng.`
  } : null;
  return {
    month: monthAt(now),
    lookedUpCount,
    waitAdviceCount,
    totalPotentialVnd,
    equivalent,
    equivalentReason: unit ? null : "NO_VERIFIED_SUITABLE_UNIT",
    label: "ti\u1EC1m n\u0103ng",
    text: `Mua Kh\xF4n th\xE1ng n\xE0y: \u0111\xE3 tra ${lookedUpCount} m\xF3n, nh\u1EADn ${waitAdviceCount} l\u1EDDi khuy\xEAn N\xEAn \u0111\u1EE3i \u0111\u1EC3 c\xE2n nh\u1EAFc tr\xE1nh mua h\u1EDB; ti\u1EBFt ki\u1EC7m ti\u1EC1m n\u0103ng ${money(totalPotentialVnd)}. \u01AF\u1EDBc t\xEDnh t\u1EEB ho\u1EA1t \u0111\u1ED9ng tr\xEAn thi\u1EBFt b\u1ECB, ch\u01B0a x\xE1c nh\u1EADn giao d\u1ECBch.`
  };
}
__name(buildMonthlySmartRecap, "buildMonthlySmartRecap");
function retentionHonestyGate(entry, { snapshot, localState, now = Date.now(), savingsUnits = [] } = {}) {
  if (!entry || !copyGate(entry.text) || !/tiềm năng|ước tính/iu.test(entry.text)) return false;
  const expected = entry.kind === "post-click" ? detectPostClickBetterDeal(localState?.localClickHistory, snapshot, { now }) : entry.kind === "monthly-recap" ? [buildMonthlySmartRecap(localState, snapshot, { now, savingsUnits })] : [];
  const canonical = /* @__PURE__ */ __name((value) => value && typeof value === "object" ? Array.isArray(value) ? value.map(canonical) : Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value, "canonical");
  return expected.some((value) => JSON.stringify(canonical({ ...value, kind: entry.kind })) === JSON.stringify(canonical(entry)));
}
__name(retentionHonestyGate, "retentionHonestyGate");

// lib/copy-gate.mjs
var fold = /* @__PURE__ */ __name((value) => value.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase(), "fold");
var entryKeys = ["id", "template", "variant", "values", "text", "sources", "checkedAt", "expiresAt"];
var sourceKeys = ["shelfId", "itemId", "label", "checkedAt", "goPath", "event", "startsAt", "expiresAt"];
function copyDeadline(template, generated) {
  if (template === "lead:neutral") return generated + 3 * 36e5;
  const hour = 36e5, local = new Date(generated + 7 * hour);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 7 * hour;
  const boundary = template.startsWith("lead:") && ["morning", "noon", "afternoon", "evening", "lateNight"].includes(template.slice(5)) ? [5, 11, 14, 18, 22, 24].find((end) => midnight + end * hour > generated) : 24;
  return Math.min(generated + 3 * hour, midnight + boundary * hour);
}
__name(copyDeadline, "copyDeadline");
var rewriteGroups = [["b\u1EDBt", "gi\u1EA3m"], ["gh\xE9", "xem"], ["c\xE2n nh\u1EAFc", "tham kh\u1EA3o"], ["t\u1EA1i", "\u1EDF"]];
var escape = /* @__PURE__ */ __name((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "escape");
var wording = new RegExp(rewriteGroups.flat().map(escape).join("|"), "gu");
function literalPattern(value) {
  let result = "", start = 0;
  for (const match of value.matchAll(wording)) {
    result += escape(value.slice(start, match.index)) + "(?:" + rewriteGroups.find((group) => group.includes(match[0])).map(escape).join("|") + ")";
    start = match.index + match[0].length;
  }
  return result + escape(value.slice(start));
}
__name(literalPattern, "literalPattern");
function rewriteGate(entry) {
  if (!copyGate(entry.text) || !renderCopy(entry.template, entry.variant, entry.values)) return false;
  const pattern = templateBank(entry.template)[entry.variant];
  let expression = "", start = 0;
  for (const match of pattern.matchAll(/\{(\w+)\}/g)) {
    expression += literalPattern(pattern.slice(start, match.index)) + escape(entry.values[match[1]]);
    start = match.index + match[0].length;
  }
  return new RegExp("^" + expression + literalPattern(pattern.slice(start)) + "$", "u").test(entry.text);
}
__name(rewriteGate, "rewriteGate");
function copyGate(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 650 || /[<>\p{Cc}\p{Cf}]|https?:|www\.|javascript:|\/\/|\/go\//iu.test(value)) return false;
  return !/hoa\s*hong|affiliate|commission|chua co|thieu (?:du lieu|nguon)|khong the|han che|dang cho|gia goc|chi con|sap het|dem nguoc|khan hiem|re nhat|dam bao|chac chan|100\s*%|crypto|ca cuoc|tpcn|vay tien|thuc pham chuc nang/iu.test(fold(value));
}
__name(copyGate, "copyGate");
function honestyGate(entry, { snapshot, links = [], now = Date.now(), localState, savingsUnits = [] } = {}) {
  if (entry?.kind === "post-click" || entry?.kind === "monthly-recap")
    return retentionHonestyGate(entry, { snapshot, localState, now, savingsUnits });
  if (!entry || !snapshot || !Array.isArray(entry.sources) || !entry.sources.length || Object.keys(entry).some((key) => !entryKeys.includes(key)) || entry.sources.some((source) => !source || typeof source !== "object" || Object.keys(source).some((key) => !sourceKeys.includes(key))) || !copyGate(entry.text) || Object.values(entry.values ?? {}).some((value) => !copyGate(value)) || !rewriteGate(entry)) return false;
  const generated = sourceTime(snapshot.generatedAt), checked = sourceTime(entry.checkedAt), end = sourceTime(entry.expiresAt);
  if (!(generated <= now && checked <= generated && end > now && end <= copyDeadline(entry.template, generated))) return false;
  const items = entry.sources.map((source) => {
    if (source.shelfId !== "sale-calendar") return snapshot.shelves.find((shelf) => shelf.id === source.shelfId)?.items.find((item) => item.id === source.itemId);
    const link = links.find((link2) => link2.goPath === source.goPath);
    let host;
    try {
      host = new URL(link?.destination_url).hostname;
    } catch {
      return null;
    }
    if (!link || !(sourceTime(source.startsAt) <= generated) || !(sourceTime(source.expiresAt) > generated) || !copyGate(source.event) || host !== source.label || !entertainmentAction(link.destination_url, { links, now, fixtureOnly: snapshot.fixtureOnly }).href) return null;
    return { status: "AVAILABLE", goPath: source.goPath, source, expiresAt: source.expiresAt };
  });
  if (items.some((item, i) => !item || item.status !== "AVAILABLE" || !item.goPath || item.goPath !== entry.sources[i].goPath || item.source.label !== entry.sources[i].label || item.source.checkedAt !== entry.sources[i].checkedAt || sourceTime(item.expiresAt) < end || sourceTime(item.source.checkedAt) > generated)) return false;
  if (entry.template.startsWith("swipe:")) {
    const item = items[0], expected = {
      "swipe:title": { title: item.title },
      "swipe:price": { price: new Intl.NumberFormat("vi-VN").format(item.priceVnd) + "\u0111" },
      "swipe:venuePrice": { price: new Intl.NumberFormat("vi-VN").format(item.priceVnd) + "\u0111" },
      "swipe:source": { label: item.source.label.replace(/^www\./, "") }
    }[entry.template];
    if (items.length !== 1 || !expected || JSON.stringify(entry.values) !== JSON.stringify(expected)) return false;
  }
  return checked === Math.min(...items.map((item) => sourceTime(item.source.checkedAt)));
}
__name(honestyGate, "honestyGate");
function currentLead(entry, options) {
  if (honestyGate(entry, options)) return entry;
  const generated = sourceTime(options.snapshot.generatedAt);
  if (!entry?.template?.startsWith("lead:") || sourceTime(entry.expiresAt) !== copyDeadline(entry.template, generated) || !honestyGate(entry, { ...options, now: generated })) return null;
  const fallback = {
    ...entry,
    template: "lead:neutral",
    values: { block: entry.values.block },
    text: renderCopy("lead:neutral", entry.variant, { block: entry.values.block }),
    expiresAt: new Date(Math.min(copyDeadline("lead:neutral", generated), ...entry.sources.map((source) => source.shelfId === "sale-calendar" ? sourceTime(source.expiresAt) : sourceTime(options.snapshot.shelves.find((shelf) => shelf.id === source.shelfId)?.items.find((item) => item.id === source.itemId)?.expiresAt)))).toISOString()
  };
  return honestyGate(fallback, options) ? fallback : null;
}
__name(currentLead, "currentLead");
function validateCopy(copy, options) {
  if (!copy || !Array.isArray(copy.tips) || !copy.blockLeads || typeof copy.blockLeads !== "object" || Array.isArray(copy.blockLeads) || copy.generatedAt !== options.snapshot.generatedAt) return false;
  if (Object.entries(copy.blockLeads).some(([id, entry]) => !options.snapshot.shelves.some((shelf) => shelf.id === id) || entry?.id !== "lead:" + id || !entry?.template?.startsWith("lead:") || !entry?.sources?.some((source) => source?.shelfId === id))) return false;
  return [...copy.tips, ...Object.values(copy.blockLeads)].every((entry) => honestyGate(entry, options));
}
__name(validateCopy, "validateCopy");

// lib/sale-calendar.mjs
import { createHash as createHash3 } from "node:crypto";

// lib/danang-venues.mjs
var DAY4 = 864e5;
var TTL2 = 90 * DAY4;
var OFFSET3 = 7 * 36e5;

// lib/price-integrity-auditor.mjs
var PRICE_FLOORS = Object.freeze([
  ["headphones", 39e3, ["tai nghe", "headphones", "earbuds"]],
  ["charger", 39e3, ["cu sac", "adapter sac", "charger"]],
  ["power-bank", 69e3, ["sac du phong", "power bank"]],
  ["keyboard", 49e3, ["ban phim", "keyboard"]],
  ["mouse", 39e3, ["chuot", "mouse"]],
  ["thermal-bottle", 39e3, ["binh giu nhiet", "thermal bottle"]],
  ["air-fryer", 299e3, ["noi chien", "air fryer"]],
  ["iron", 79e3, ["ban ui", "ban la", "steam iron"]],
  ["backpack", 49e3, ["balo", "ba lo", "backpack"]],
  ["kettle", 99e3, ["am sieu toc", "binh dun", "kettle"]],
  ["rice-cooker", 199e3, ["noi com dien", "rice cooker"]],
  ["blender", 99e3, ["may xay", "blender"]],
  ["fan", 79e3, ["quat dien", "quat dung", "electric fan"]],
  ["vacuum", 199e3, ["may hut bui", "vacuum"]],
  ["induction-cooker", 199e3, ["bep tu", "bep hong ngoai", "induction cooker"]],
  ["hair-dryer", 49e3, ["may say toc", "hair dryer"]],
  ["electric-toothbrush", 49e3, ["ban chai dien", "electric toothbrush"]],
  ["speaker", 49e3, ["loa bluetooth", "loa khong day", "speaker"]],
  ["smartwatch", 99e3, ["dong ho thong minh", "smartwatch"]],
  ["monitor", 499e3, ["man hinh may tinh", "monitor"]],
  ["ssd", 99e3, ["o cung ssd", "ssd"]],
  ["memory-card", 39e3, ["the nho", "memory card"]],
  ["router", 99e3, ["bo phat wifi", "router"]],
  ["phone", 499e3, ["dien thoai", "smartphone"]],
  ["tablet", 699e3, ["may tinh bang", "tablet"]]
].map(([group, floorVnd, aliases3]) => Object.freeze({ group, floorVnd, aliases: Object.freeze(aliases3) })));

// lib/decide.mjs
var DECISION_LABELS = Object.freeze(["N\xEAn mua", "Mua \u0111\u01B0\u1EE3c, c\xF3 m\xE3", "N\xEAn \u0111\u1EE3i", "Ch\u01B0a \u0111\u1EE7 c\u0103n c\u1EE9"]);

// lib/daily-picks.mjs
var HOUR2 = 36e5;
var TTL3 = 48 * HOUR2;
var PICK_PLATFORMS = Object.freeze(["shopee", "tiktokshop", "lazada", "tiki", "cellphones"]);
var DAILY_PICKS_SCHEDULE = Object.freeze({ cron: "0 23 * * *", timezone: "Asia/Ho_Chi_Minh" });
var vietnamDay = /* @__PURE__ */ __name((now) => new Date(now + 7 * HOUR2).toISOString().slice(0, 10), "vietnamDay");

// lib/notification-outbox.mjs
import { createHash as createHash2 } from "node:crypto";
var NOTIFICATION_CHANNELS = Object.freeze(["telegram", "zalo", "webpush"]);

// lib/sale-calendar.mjs
var SALE_PLATFORMS = Object.freeze(["shopee", "tiktokshop", "lazada", "tiki"]);
var SALE_COLUMNS = Object.freeze(["platform", "event", "start", "end", "source_url", "verified_at"]);
var HOUR3 = 36e5;
var DAY5 = 24 * HOUR3;
function rollingJourney(events = [], { now = Date.now() } = {}) {
  if (!Number.isFinite(now)) throw Error("SALE_INPUT_INVALID");
  const midnight = sourceTime(`${vietnamDay(now)}T00:00:00+07:00`);
  const verified = events.filter((row) => row.status === "verified" && row.verified !== false && sourceTime(row.verifiedAt) <= now && sourceTime(row.end) > now && sourceTime(row.end) > sourceTime(row.start)).sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  return Array.from({ length: 14 }, (_, index) => {
    const from = midnight + index * DAY5, through = from + DAY5, date2 = vietnamDay(from);
    const day = Number(date2.slice(8)), month = Number(date2.slice(5, 7));
    const today = verified.filter((row) => sourceTime(row.start) < through && sourceTime(row.end) > from);
    const timedToday = today.filter((row) => row.datePrecision !== "day");
    const timedTarget = timedToday[0] ?? verified.find((row) => row.datePrecision !== "day" && sourceTime(row.start) >= through);
    const occasion = day === month ? "DOUBLE_DAY" : [15, 25].includes(day) ? "PAYDAY" : "DAILY";
    const action = timedToday.length ? index === 0 && sourceTime(timedTarget.start) > now ? "ADD_TO_CART" : "CHECK_PRICE" : timedTarget ? sourceTime(timedTarget.start) - Math.max(now, from) <= DAY5 ? "ADD_TO_CART" : "SAVE_CODES" : today.length ? "CHECK_PRICE" : "REVIEW_SAVED";
    const actions = {
      CHECK_PRICE: "So gi\xE1 v\xE0 \u0111i\u1EC1u ki\u1EC7n tr\u01B0\u1EDBc khi ch\u1ED1t",
      ADD_TO_CART: "B\u1ECF gi\u1ECF m\xF3n c\u1EA7n mua, ki\u1EC3m \u0111i\u1EC1u ki\u1EC7n m\xE3",
      SAVE_CODES: "L\u01B0u m\xE3 ph\xF9 h\u1EE3p tr\u01B0\u1EDBc gi\u1EDD m\u1EDF sale",
      REVIEW_SAVED: "Xem l\u1EA1i m\xF3n \u0111\xE3 l\u01B0u v\xE0 ng\xE2n s\xE1ch"
    };
    const milestone = index === 0 && timedTarget ? sourceTime(timedTarget.start) > now ? timedTarget.start : timedTarget.end : null;
    return {
      date: date2,
      theme: today[0]?.theme || (today.length ? today[0].title : "Ch\u1ECDn m\xF3n \u0111\xE1ng ti\u1EC1n"),
      occasion,
      action,
      actionText: actions[action],
      eventIds: today.map((row) => row.id),
      timeSlots: today.filter((row) => row.datePrecision !== "day").map((row) => ({ eventId: row.id, platform: row.platform, startsAt: row.start, endsAt: row.end })),
      ...today.some((row) => row.datePrecision === "day") ? { dateRanges: today.filter((row) => row.datePrecision === "day").map((row) => ({
        eventId: row.id,
        platform: row.platform,
        title: row.title,
        startsOn: vietnamDay(sourceTime(row.start)),
        endsOn: vietnamDay(sourceTime(row.end) - 1)
      })) } : {},
      verified: Boolean(milestone),
      targetEventId: milestone ? timedTarget.id : null,
      verifiedExpiresAt: milestone,
      countdownSeconds: milestone ? Math.floor((sourceTime(milestone) - now) / 1e3) : null
    };
  });
}
__name(rollingJourney, "rollingJourney");

// lib/assistant-and-combo-generator.mjs
var HOUR4 = 36e5;
var MINUTE2 = 6e4;
var iso2 = /* @__PURE__ */ __name((time2) => new Date(time2).toISOString(), "iso");
var date = /* @__PURE__ */ __name((time2) => iso2(time2 + 7 * HOUR4).slice(0, 10), "date");
function mealSlot(now) {
  const hour = new Date(now + 7 * HOUR4).getUTCHours();
  return hour >= 5 && hour < 10 ? "sang" : hour >= 10 && hour < 14 ? "trua" : hour >= 14 && hour < 18 ? "chieu" : "khuya";
}
__name(mealSlot, "mealSlot");
function distanceKm(a, b) {
  const rad = /* @__PURE__ */ __name((value) => value * Math.PI / 180, "rad");
  const d = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(d)));
}
__name(distanceKm, "distanceKm");
var district = /* @__PURE__ */ __name((value) => ["hai-chau", "thanh-khe", "son-tra", "ngu-hanh-son", "lien-chieu", "cam-le", "hoa-vang"].includes(value), "district");
var open = /* @__PURE__ */ __name((schedule, at) => {
  try {
    return evaluateHours(schedule, at);
  } catch {
    return null;
  }
}, "open");
var staysOpen = /* @__PURE__ */ __name((schedule, start, end) => {
  const state = open(schedule, start);
  return state?.openNow && (!state.closeAt || Date.parse(state.closeAt) > end);
}, "staysOpen");
var near = /* @__PURE__ */ __name((a, b) => a.district === b.district && distanceKm(a, b) <= 3, "near");
var empty = /* @__PURE__ */ __name((reason) => ({ status: "EMPTY", reason, answer: null }), "empty");
function currentAssistant(bundle, { now = Date.now(), links = [], allowFixtures = false, config } = {}) {
  const result = structuredClone(bundle);
  const expired = Date.parse(bundle.generatedAt) > now || Date.parse(bundle.expiresAt) <= now || bundle.fixtureOnly && !allowFixtures;
  const actionValid = /* @__PURE__ */ __name((goPath) => {
    const row = links.find((row2) => row2.goPath === goPath);
    return row && entertainmentAction(row.destination_url, { links, now, fixtureOnly: bundle.fixtureOnly && allowFixtures, config }).href === goPath;
  }, "actionValid");
  for (const [amount, cell] of Object.entries(result.budgets)) if (cell.answer && (expired || Date.parse(cell.answer.expiresAt) <= now || !actionValid(cell.answer.product.goPath) || !actionValid(cell.answer.coupon.goPath))) result.budgets[amount] = empty("EXPIRED_OR_ACTION_HELD");
  for (const [slot, cell] of Object.entries(result.meals)) if (cell.answer && (expired || slot !== mealSlot(now) || Date.parse(cell.answer.expiresAt) <= now || ![cell.answer.primary, cell.answer.backup].every((row) => open(row.hours, now)?.openNow))) result.meals[slot] = empty("EXPIRED_OR_CLOSED");
  result.tonight = result.tonight.filter((row) => !expired && Date.parse(row.expiresAt) > now && actionValid(row.goPath) && [row.food, row.coffee].every((place) => open(place.hours, now)?.openNow));
  if (result.tonight.length < 3) result.tonightReason = "INSUFFICIENT_VERIFIED_SAME_DISTRICT_ITINERARIES";
  return result;
}
__name(currentAssistant, "currentAssistant");
function assistantErrors(bundle, options = {}) {
  const now = options.now ?? Date.now(), errors = [];
  if (Date.parse(bundle.generatedAt) > now || Date.parse(bundle.expiresAt) > Date.parse(bundle.generatedAt) + 2 * HOUR4) errors.push("ASSISTANT_WINDOW");
  if (bundle.tonight.length > 3) errors.push("COMBO_LIMIT");
  for (const [amount, cell] of Object.entries(bundle.budgets)) if (cell.answer) {
    const row = cell.answer;
    if (![row.product.priceVnd, row.discountVnd, row.finalPriceVnd].every(Number.isSafeInteger) || row.discountVnd <= 0 || row.finalPriceVnd !== row.product.priceVnd - row.discountVnd || row.finalPriceVnd > Number(amount)) errors.push("BUDGET_ARITHMETIC");
  }
  const checkPlace = /* @__PURE__ */ __name((row) => {
    if (!district(row.district) || !Number.isFinite(row.lat) || !Number.isFinite(row.lng) || !open(row.hours, now)?.openNow || Date.parse(row.checkedAt) > now || Date.parse(row.expiresAt) <= now) errors.push("PLACE_CLOSED_OR_UNVERIFIED");
  }, "checkPlace");
  for (const cell of Object.values(bundle.meals)) if (cell.answer) {
    const { primary, backup } = cell.answer;
    [primary, backup].forEach(checkPlace);
    if (primary.id === backup.id || !near(primary, backup) || Math.abs(cell.answer.distanceKm - distanceKm(primary, backup)) > 1e-5) errors.push("BACKUP_DISTANCE");
  }
  for (const row of bundle.tonight) {
    [row.food, row.coffee].forEach(checkPlace);
    if (!near(row.food, row.coffee) || !near(row.food, row.cinema) || !near(row.coffee, row.cinema) || date(Date.parse(row.showtime)) !== date(now) || Date.parse(row.showtime) <= now || Date.parse(row.coffeeAt) !== Date.parse(row.foodAt) + 50 * MINUTE2 || Date.parse(row.showtime) <= Date.parse(row.foodAt) + 100 * MINUTE2 || !staysOpen(row.food.hours, Date.parse(row.foodAt), Date.parse(row.foodAt) + 40 * MINUTE2) || !staysOpen(row.coffee.hours, Date.parse(row.coffeeAt), Date.parse(row.coffeeAt) + 30 * MINUTE2) || !row.shareText.includes("https://jayt43.com" + row.goPath)) errors.push("COMBO_ROUTE");
  }
  if (JSON.stringify(currentAssistant(bundle, options)) !== JSON.stringify(bundle)) errors.push("ASSISTANT_EXPIRED_OR_ACTION_HELD");
  return errors;
}
__name(assistantErrors, "assistantErrors");

// config/assistant-combos.schema.json
var assistant_combos_schema_default = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "urn:jayt:assistant-combos-v1",
  type: "object",
  additionalProperties: false,
  required: ["schema", "generatedAt", "expiresAt", "fixtureOnly", "timeZone", "currentMealSlot", "budgets", "meals", "tonight", "tonightReason"],
  properties: {
    schema: { const: "jayt-assistant-combos-v1" },
    generatedAt: { type: "string", format: "date-time" },
    expiresAt: { type: "string", format: "date-time" },
    fixtureOnly: { type: "boolean" },
    timeZone: { const: "Asia/Ho_Chi_Minh" },
    currentMealSlot: { enum: ["sang", "trua", "chieu", "khuya"] },
    budgets: { type: "object", additionalProperties: false, required: ["100000", "200000", "300000", "500000"], properties: {
      "100000": { $ref: "#/$defs/budget" },
      "200000": { $ref: "#/$defs/budget" },
      "300000": { $ref: "#/$defs/budget" },
      "500000": { $ref: "#/$defs/budget" }
    } },
    meals: { type: "object", additionalProperties: false, required: ["sang", "trua", "chieu", "khuya"], properties: {
      sang: { $ref: "#/$defs/meal" },
      trua: { $ref: "#/$defs/meal" },
      chieu: { $ref: "#/$defs/meal" },
      khuya: { $ref: "#/$defs/meal" }
    } },
    tonight: { type: "array", items: { $ref: "#/$defs/combo" } },
    tonightReason: { type: ["string", "null"] }
  },
  $defs: {
    text: { type: "string", minLength: 1, pattern: "^[^<>]+$" },
    time: { type: "string", format: "date-time" },
    go: { type: "string", pattern: "^/go/[A-Za-z0-9_-]+$" },
    money: { type: "number", minimum: 0 },
    point: { type: "object", additionalProperties: false, required: ["id", "district", "lat", "lng", "directions"], properties: {
      id: { $ref: "#/$defs/text" },
      district: { $ref: "#/$defs/text" },
      lat: { type: "number" },
      lng: { type: "number" },
      directions: { $ref: "#/$defs/place/properties/directions" }
    } },
    place: { type: "object", additionalProperties: false, required: ["id", "kind", "name", "district", "lat", "lng", "priceVnd", "directions", "hours", "checkedAt", "expiresAt"], properties: {
      id: { $ref: "#/$defs/text" },
      kind: { enum: ["restaurant", "cafe"] },
      name: { $ref: "#/$defs/text" },
      district: { $ref: "#/$defs/text" },
      lat: { type: "number" },
      lng: { type: "number" },
      priceVnd: { $ref: "#/$defs/money" },
      directions: { type: "string", pattern: "^https://www[.]google[.]com/maps/dir/\\?api=1&destination=[0-9.,]+$" },
      hours: { type: "object" },
      checkedAt: { $ref: "#/$defs/time" },
      expiresAt: { $ref: "#/$defs/time" }
    } },
    empty: { type: "object", additionalProperties: false, required: ["status", "reason", "answer"], properties: {
      status: { const: "EMPTY" },
      reason: { $ref: "#/$defs/text" },
      answer: { type: "null" }
    } },
    budget: { anyOf: [{ $ref: "#/$defs/empty" }, { type: "object", additionalProperties: false, required: ["status", "reason", "answer"], properties: {
      status: { const: "READY" },
      reason: { type: "null" },
      answer: { type: "object", additionalProperties: false, required: ["product", "coupon", "discountVnd", "finalPriceVnd", "expiresAt"], properties: {
        product: { type: "object", additionalProperties: false, required: ["id", "name", "platform", "priceVnd", "goPath"], properties: {
          id: { $ref: "#/$defs/text" },
          name: { $ref: "#/$defs/text" },
          platform: { $ref: "#/$defs/text" },
          priceVnd: { $ref: "#/$defs/money" },
          goPath: { $ref: "#/$defs/go" }
        } },
        coupon: { type: "object", additionalProperties: false, required: ["id", "code", "terms", "goPath"], properties: {
          id: { $ref: "#/$defs/text" },
          code: { $ref: "#/$defs/text" },
          terms: { $ref: "#/$defs/text" },
          goPath: { $ref: "#/$defs/go" }
        } },
        discountVnd: { $ref: "#/$defs/money" },
        finalPriceVnd: { $ref: "#/$defs/money" },
        expiresAt: { $ref: "#/$defs/time" }
      } }
    } }] },
    meal: { anyOf: [{ $ref: "#/$defs/empty" }, { type: "object", additionalProperties: false, required: ["status", "reason", "answer"], properties: {
      status: { const: "READY" },
      reason: { type: "null" },
      answer: { type: "object", additionalProperties: false, required: ["primary", "backup", "distanceKm", "expiresAt"], properties: {
        primary: { $ref: "#/$defs/place" },
        backup: { $ref: "#/$defs/place" },
        distanceKm: { type: "number", minimum: 0 },
        expiresAt: { $ref: "#/$defs/time" }
      } }
    } }] },
    combo: { type: "object", additionalProperties: false, required: ["food", "coffee", "cinema", "movie", "showtime", "goPath", "foodAt", "coffeeAt", "expiresAt", "shareText", "shareUrl"], properties: {
      food: { $ref: "#/$defs/place" },
      coffee: { $ref: "#/$defs/place" },
      cinema: { $ref: "#/$defs/point" },
      movie: { $ref: "#/$defs/text" },
      showtime: { $ref: "#/$defs/time" },
      foodAt: { $ref: "#/$defs/time" },
      coffeeAt: { $ref: "#/$defs/time" },
      expiresAt: { $ref: "#/$defs/time" },
      goPath: { $ref: "#/$defs/go" },
      shareText: { $ref: "#/$defs/text" },
      shareUrl: { type: "string", pattern: "^https://zalo[.]me/share\\?url=" }
    } }
  }
};

// lib/swipe-deck-packager.mjs
var PRODUCT_SHELVES = ["deals", "books", "quick-picks"];
var LOCAL_SHELVES = ["danang-places", "danang-coffee"];
var BUDGETS = [1e5, 3e5, 5e5];
var money3 = /* @__PURE__ */ __name((value) => new Intl.NumberFormat("vi-VN").format(value) + "\u0111", "money");
var closePrice = /* @__PURE__ */ __name((a, b) => Math.max(a, b) <= Math.min(a, b) * 1.25, "closePrice");
var nearest = /* @__PURE__ */ __name((card) => (a, b) => Math.abs(a.priceVnd - card.priceVnd) - Math.abs(b.priceVnd - card.priceVnd) || a.id.localeCompare(b.id), "nearest");
var swapTarget = /* @__PURE__ */ __name((card) => card.kind === "venue" ? card.venueId : card.platform, "swapTarget");
function inlineCoupon(item, snapshot, { now, links }) {
  const coupon = item.bestCouponInline;
  if (!coupon) return null;
  const voucher = snapshot.shelves.find((s) => s.id === "vouchers-" + platformKey(item))?.items.find((row) => row.id === coupon.couponId);
  const entry = links.find((link) => link.goPath === coupon.source?.goPath);
  return voucher?.status === "AVAILABLE" && voucher.code === coupon.code && voucher.terms === coupon.terms && copyGate(coupon.code) && copyGate(coupon.terms) && entry && entertainmentAction(entry.destination_url, { links, now, fixtureOnly: snapshot.fixtureOnly }).href === coupon.source.goPath && JSON.stringify(voucher.source) === JSON.stringify(coupon.source) && coupon.source.goPath && sourceTime(coupon.expiresAt) > now && sourceTime(coupon.expiresAt) <= sourceTime(voucher.expiresAt) && Number.isSafeInteger(coupon.discountVnd) && coupon.discountVnd > 0 && coupon.discountVnd < item.priceVnd && coupon.remainingVnd === item.priceVnd - coupon.discountVnd ? coupon : null;
}
__name(inlineCoupon, "inlineCoupon");
function refreshSwipeCoupons(snapshot, options) {
  for (const shelf of snapshot.shelves) for (const item of shelf.items)
    if (item.bestCouponInline && !inlineCoupon(item, snapshot, options)) delete item.bestCouponInline;
}
__name(refreshSwipeCoupons, "refreshSwipeCoupons");
function summary(item, shelfId, snapshot, options) {
  const values = [{ title: item.title }, { price: money3(item.priceVnd) }, { label: item.source.label.replace(/^www\./, "") }];
  return ["title", LOCAL_SHELVES.includes(shelfId) ? "venuePrice" : "price", "source"].map((kind, i) => {
    const template = "swipe:" + kind;
    const entry = {
      id: "swipe:" + item.id + ":" + kind,
      template,
      variant: 0,
      values: values[i],
      text: renderCopy(template, 0, values[i]),
      sources: [{ shelfId, itemId: item.id, ...item.source }],
      checkedAt: item.source.checkedAt,
      expiresAt: new Date(Math.min(sourceTime(item.expiresAt), copyDeadline(template, sourceTime(snapshot.generatedAt)))).toISOString()
    };
    return entry.text?.length <= 120 && honestyGate(entry, { snapshot, ...options }) ? entry : null;
  });
}
__name(summary, "summary");
function packageSwipeDecks(snapshot, { links = [], now = Date.now() } = {}) {
  const seen = /* @__PURE__ */ new Set(), eligible = [];
  for (const shelf of snapshot.shelves) {
    const local2 = LOCAL_SHELVES.includes(shelf.id);
    if (!local2 && !PRODUCT_SHELVES.includes(shelf.id)) continue;
    for (const item of shelf.items) {
      if (seen.has(item.id) || item.status !== "AVAILABLE" || !safeImage(item.image) || !safeGo(item.goPath) || item.source.goPath !== item.goPath || !Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0 || !(sourceTime(item.source.checkedAt) <= now && sourceTime(item.expiresAt) > now)) continue;
      const entry = links.find((link) => link.goPath === item.goPath);
      if (!entry || entertainmentAction(entry.destination_url, { links, now, fixtureOnly: snapshot.fixtureOnly }).href !== item.goPath) continue;
      const platform = platformKey(item);
      const groupKey = local2 ? shelf.id : item.swipeGroup;
      if (!groupKey || !local2 && (!PLATFORMS.includes(platform) || !/^(subtype|identity):/.test(groupKey))) continue;
      if (local2 && (!item.openingHours || !validateHours(item.openingHours.schedule) || !(sourceTime(item.openingHours.checkedAt) <= now && sourceTime(item.openingHours.expiresAt) > now))) continue;
      const hours = local2 ? evaluateHours(item.openingHours.schedule, now) : null;
      if (local2 && !hours?.openNow) continue;
      const threeSecondSummary = summary(item, shelf.id, snapshot, { links, now });
      if (threeSecondSummary.some((entry2) => !entry2)) continue;
      seen.add(item.id);
      eligible.push({
        id: item.id,
        shelfId: shelf.id,
        title: item.title,
        platform,
        groupKey,
        kind: local2 ? "venue" : "product",
        ...local2 ? { venueId: item.venueId ?? item.id } : {},
        priceVnd: item.priceVnd,
        image: item.image,
        source: { ...item.source },
        // A preloaded card must stop when its copy or open-hours evidence stops.
        expiresAt: new Date(Math.min(
          sourceTime(item.expiresAt),
          ...threeSecondSummary.map((entry2) => sourceTime(entry2.expiresAt)),
          ...local2 ? [sourceTime(item.openingHours.expiresAt), hours.closeAt ? sourceTime(hours.closeAt) : Infinity] : []
        )).toISOString(),
        goPath: item.goPath,
        threeSecondSummary,
        bestCouponInline: inlineCoupon(item, snapshot, { now, links }),
        swapCandidateIds: []
      });
    }
  }
  for (const card of eligible) {
    const candidates = eligible.filter((other) => other.id !== card.id && other.groupKey === card.groupKey && other.kind === card.kind && swapTarget(other) !== swapTarget(card) && closePrice(card.priceVnd, other.priceVnd)).sort(nearest(card));
    const diverse = candidates.filter((other, i) => candidates.findIndex((row) => swapTarget(row) === swapTarget(other)) === i);
    card.swapCandidateIds = [...diverse, ...candidates.filter((other) => !diverse.includes(other))].slice(0, 2).map((item) => item.id);
  }
  const cards = eligible.filter((card) => card.swapCandidateIds.length);
  const shift = Math.floor(sourceTime(snapshot.generatedAt) / 72e5);
  const rotate = /* @__PURE__ */ __name((list2) => list2.length ? [...list2.slice(shift % list2.length), ...list2.slice(0, shift % list2.length)] : [], "rotate");
  const queues = PLATFORMS.map((platform) => rotate(cards.filter((card) => card.kind === "product" && card.platform === platform)));
  const local = rotate(cards.filter((card) => card.kind === "venue")).filter((card, i, all) => all.findIndex((other) => other.venueId === card.venueId) === i).slice(0, 2);
  const dailyQuickSwipe = [];
  for (let round = 0; round < 2; round++) {
    for (const queue of queues) if (queue[round]) dailyQuickSwipe.push(queue[round]);
    if (local[round]) dailyQuickSwipe.push(local[round]);
  }
  for (const card of rotate(cards.filter((card2) => card2.kind === "product"))) {
    if (dailyQuickSwipe.filter((row) => row.kind === "product").length >= 10) break;
    if (!dailyQuickSwipe.some((row) => row.id === card.id)) dailyQuickSwipe.push(card);
  }
  const headToHeadPairs = [], paired = /* @__PURE__ */ new Set();
  for (const card of cards.filter((card2) => card2.kind === "product")) for (const budgetVnd of BUDGETS) {
    if (card.priceVnd > budgetVnd) continue;
    const key = card.groupKey + ":" + budgetVnd;
    if (paired.has(key)) continue;
    const offers = [card];
    for (const other of cards.filter((other2) => other2.kind === "product" && other2.groupKey === card.groupKey && other2.priceVnd <= budgetVnd).sort(nearest(card))) {
      if (offers.some((row) => row.platform === other.platform) || !offers.every((row) => closePrice(row.priceVnd, other.priceVnd))) continue;
      offers.push(other);
      if (offers.length === 3) break;
    }
    if (offers.length < 2) continue;
    paired.add(key);
    headToHeadPairs.push({ id: key, groupKey: card.groupKey, budgetVnd, itemIds: offers.map((row) => row.id) });
  }
  const missingReasons = PLATFORMS.filter((_, i) => !queues[i].length).map((platform) => "MISSING_PLATFORM:" + platform);
  if (local.length < 2) missingReasons.push("OPEN_VENUES_BELOW_2");
  if (dailyQuickSwipe.length < 10) missingReasons.push("CARDS_BELOW_10");
  const selected = new Set(dailyQuickSwipe.map((card) => card.id));
  const needed = /* @__PURE__ */ new Set([...selected, ...headToHeadPairs.flatMap((pair) => pair.itemIds)]);
  for (const id of needed) for (const swap of cards.find((card) => card.id === id)?.swapCandidateIds ?? []) needed.add(swap);
  return {
    dailyQuickSwipe,
    swapCandidates: cards.filter((card) => needed.has(card.id) && !selected.has(card.id)),
    headToHeadPairs,
    coverage: { status: missingReasons.length ? dailyQuickSwipe.length ? "PARTIAL" : "EMPTY" : "READY", missingReasons }
  };
}
__name(packageSwipeDecks, "packageSwipeDecks");
function swipeDeckErrors(snapshot, options) {
  return JSON.stringify(snapshot.swipeDecks) === JSON.stringify(packageSwipeDecks(snapshot, options)) ? [] : ["SWIPE_DECK_OR_HONESTY_INVALID"];
}
__name(swipeDeckErrors, "swipeDeckErrors");

// config/community-threshold.json
var community_threshold_default = {
  copies_24h: null
};

// lib/site-snapshot.mjs
var SHELVES = Object.freeze({
  deals: "Deal \u0111\xE1ng ti\u1EC1n",
  "vouchers-shopee": "Voucher Shopee",
  "vouchers-tiktokshop": "Voucher TikTok Shop",
  "vouchers-lazada": "Voucher Lazada",
  "vouchers-tiki": "Voucher Tiki",
  "vouchers-cellphones": "Voucher CellphoneS",
  "danang-places": "\u0110\u1ECBa \u0111i\u1EC3m \u0110\xE0 N\u1EB5ng",
  "danang-cinemas": "Phim v\xE0 r\u1EA1p",
  "danang-events": "S\u1EF1 ki\u1EC7n",
  "danang-coffee": "C\xE0 ph\xEA",
  books: "S\xE1ch",
  countdown11: "L\u1ECBch 11.11",
  "quick-picks": "Ch\u1ECDn nhanh",
  "my-cabinet": "T\u1EE7 c\u1EE7a t\xF4i"
});
var safeGo = /* @__PURE__ */ __name((value) => typeof value === "string" && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(value), "safeGo");
var snapshotGoPath = /* @__PURE__ */ __name((value) => typeof value === "string" && /^\/go\/[A-Za-z0-9_-]+$/.test(value) && !safeGo(value) ? "/go/snapshot-" + value.slice("/go/".length) : value, "snapshotGoPath");
var snapshotRegistry = /* @__PURE__ */ __name((links) => links.map((link) => ({ ...link, goPath: snapshotGoPath(link.goPath) })), "snapshotRegistry");
var safeImage = /* @__PURE__ */ __name((value) => typeof value === "string" && (/^\/(?!\/)[A-Za-z0-9_./-]+$/.test(value) || /^https:\/\/[^\s<>"'\\]+$/.test(value) && (() => {
  try {
    const u = new URL(value);
    return !u.username && !u.password && !u.port;
  } catch {
    return false;
  }
})()), "safeImage");
function schemaErrors(value, schema, root = schema, path = "$") {
  if (schema.$ref) return schemaErrors(value, schema.$ref.split("/").slice(1).reduce((s, key) => s[key], root), root, path);
  if (schema.anyOf) return schema.anyOf.some((s) => !schemaErrors(value, s, root, path).length) ? [] : [path + ":anyOf"];
  const errors = [], fail = /* @__PURE__ */ __name((key) => errors.push(path + ":" + key), "fail");
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).some((expected) => expected === type || expected === "integer" && Number.isSafeInteger(value))) return [path + ":type"];
  if (schema.const !== void 0 && value !== schema.const) fail("const");
  if (schema.enum && !schema.enum.includes(value)) fail("enum");
  if (type === "string") {
    if (schema.minLength && value.length < schema.minLength) fail("minLength");
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail("pattern");
    if (schema.format === "date-time" && !Number.isFinite(sourceTime(value))) fail("date-time");
  }
  if (type === "number" && (!Number.isFinite(value) || schema.minimum !== void 0 && value < schema.minimum)) fail("minimum");
  if (type === "number" && schema.maximum !== void 0 && value > schema.maximum) fail("maximum");
  if (type === "array") {
    if (schema.minItems && value.length < schema.minItems) fail("minItems");
    if (schema.maxItems !== void 0 && value.length > schema.maxItems) fail("maxItems");
    value.forEach((v, i) => errors.push(...schemaErrors(v, schema.items, root, `${path}[${i}]`)));
  }
  if (type === "object") {
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) fail("required:" + key);
    for (const key of Object.keys(value)) {
      if (schema.properties?.[key]) errors.push(...schemaErrors(value[key], schema.properties[key], root, path + "." + key));
      else if (schema.additionalProperties === false) fail("additional:" + key);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") errors.push(...schemaErrors(value[key], schema.additionalProperties, root, path + "." + key));
    }
  }
  return errors;
}
__name(schemaErrors, "schemaErrors");
function validateSnapshot(snapshot, schema, { now = Date.now(), links = [], allowFixtures = false, communityMinimum = community_threshold_default.copies_24h } = {}) {
  const errors = schemaErrors(snapshot, schema);
  if (snapshot.community) for (const [code, value] of Object.entries(snapshot.community)) {
    if (!Number.isSafeInteger(communityMinimum) || communityMinimum < 1 || value?.copies_24h < communityMinimum || value?.as_of !== snapshot.generatedAt || !snapshot.shelves.some((s) => s.id.startsWith("vouchers-") && s.items.some((item) => item.code === code && item.status === "AVAILABLE")))
      errors.push("COMMUNITY_GATE");
  }
  if (errors.length) return { status: "FAIL", errors };
  if (snapshot.assistantCombos) {
    const shape = schemaErrors(snapshot.assistantCombos, assistant_combos_schema_default);
    errors.push(...shape);
    if (!shape.length) errors.push(...assistantErrors(snapshot.assistantCombos, { now, links, allowFixtures }));
  }
  if (sourceTime(snapshot.generatedAt) > now || snapshot.fixtureOnly && !allowFixtures) errors.push("SNAPSHOT_CLOCK_OR_FIXTURE");
  if (snapshot.rolling14DayJourney) {
    const journey = snapshot.rolling14DayJourney, today = new Date(now + 7 * 36e5).toISOString().slice(0, 10);
    if (!snapshot.fixtureOnly && journey.length !== 14 || journey.length > 14 || journey.some((day, index) => !copyGate(day.theme) || !copyGate(day.actionText) || day.date < today || index > 0 && Date.parse(day.date) - Date.parse(journey[index - 1].date) !== 864e5 || day.verified !== true && (day.verifiedExpiresAt != null || day.countdownSeconds != null) || day.countdownSeconds != null && (!day.verified || !(sourceTime(day.verifiedExpiresAt) > now) || !new Set([now, sourceTime(snapshot.generatedAt)].map((clock2) => Math.floor((sourceTime(day.verifiedExpiresAt) - clock2) / 1e3))).has(day.countdownSeconds) || !journey.some((entry) => entry.timeSlots?.some((slot) => slot.eventId === day.targetEventId && [slot.startsAt, slot.endsAt].includes(day.verifiedExpiresAt)))))) errors.push("SALE_JOURNEY_INVALID");
  }
  if (snapshot.copy && !validateCopy(snapshot.copy, { snapshot, links, now })) errors.push("COPY_OR_HONESTY_GATE");
  if (snapshot.swipeDecks) errors.push(...swipeDeckErrors(snapshot, { links, now }));
  if (JSON.stringify(snapshot.shelves.map((s) => s.id)) !== JSON.stringify(Object.keys(SHELVES))) errors.push("SHELF_ORDER_OR_MISSING");
  if (snapshot.under50k) {
    const items = snapshot.shelves.filter((s) => ["deals", "books"].includes(s.id)).flatMap((s) => s.items);
    if (snapshot.under50k.length > 0 && snapshot.under50k.length < 8 || new Set(snapshot.under50k).size !== snapshot.under50k.length || snapshot.under50k.some((id) => !items.some((item) => item.id === id && item.priceVnd > 0 && item.priceVnd < 5e4 && item.goPath && item.status === "AVAILABLE")))
      errors.push("UNDER50_INVALID");
  }
  const ids = /* @__PURE__ */ new Set();
  for (const shelf of snapshot.shelves) {
    if (shelf.status !== (shelf.items.length ? "READY" : "EMPTY")) errors.push("SHELF_STATUS");
    for (const [index, item] of shelf.items.entries()) {
      const key = shelf.id + ":" + item.id;
      if (ids.has(key) || item.rank !== index + 1) errors.push("RANK_OR_DUPLICATE");
      ids.add(key);
      const observed = sourceTime(item.source.checkedAt), expiry = sourceTime(item.expiresAt);
      if (!(observed <= now && expiry > now && expiry > observed && expiry - observed <= 72 * 36e5)) errors.push("HONESTY_WINDOW");
      if (item.rating_avg !== void 0 || item.review_count !== void 0) {
        const checked = sourceTime(item.ratingSource?.checkedAt);
        if (!(checked <= now && now - checked < 72 * 36e5) || item.ratingSource?.goPath !== item.goPath || !item.goPath) errors.push("RATING_SOURCE_INVALID");
      }
      if (["rating", "rating_count", "sold", "freeship", "meta_fetched_at"].some((key2) => item[key2] !== void 0)) {
        const checked = sourceTime(item.meta_fetched_at);
        if (!(checked <= now && now - checked < 72 * 36e5) || !item.goPath || item.rating !== item.rating_avg || item.rating_count !== item.review_count) errors.push("META_SOURCE_INVALID");
      }
      if (item.image !== null && !safeImage(item.image)) errors.push("IMAGE_INVALID");
      if (item.priceIntegrityBadge !== void 0) {
        const audit = item.decision?.priceIntegrity;
        if (!audit?.eligible || !Number.isInteger(audit.observationDays) || audit.observationDays < 3 || audit.priceIntegrityBadge !== item.priceIntegrityBadge || audit.code !== "PRICE_INTEGRITY_CHECKED" || !(audit.minSalePrice30d > 0 && audit.medianSalePrice30d >= audit.minSalePrice30d) || item.priceIntegrityBadge !== (item.priceVnd <= audit.minSalePrice30d ? "\u0110\xFAng gi\xE1 \u0111\xE1y 30 ng\xE0y" : item.priceVnd < audit.medianSalePrice30d ? `R\u1EBB h\u01A1n trung b\xECnh th\xE1ng ${new Intl.NumberFormat("vi-VN").format(Math.floor(audit.medianSalePrice30d - item.priceVnd))}\u0111` : null))
          errors.push("PRICE_INTEGRITY_BADGE_INVALID");
      }
      if (item.openingHours && (!validateHours(item.openingHours.schedule) || !(sourceTime(item.openingHours.checkedAt) <= now && sourceTime(item.openingHours.expiresAt) > now))) errors.push("OPENING_HOURS_INVALID");
      if (item.nextShowtimes?.some((time2) => !(sourceTime(time2) >= now && sourceTime(time2) <= now + 864e5))) errors.push("SHOWTIME_INVALID");
      if (item.rating_age !== void 0) {
        const expected = cinemaFields(item, { now });
        if (item.next_showtime !== expected.next_showtime || item.spotlight !== expected.spotlight || JSON.stringify(item.nextShowtimes) !== JSON.stringify(expected.nextShowtimes)) errors.push("CINEMA_PROJECTION_INVALID");
      }
      if (item.poster !== void 0 && (!safeImage(item.poster) || !item.posterSource || item.image !== item.poster || !(sourceTime(item.posterSource.checkedAt) <= now && sourceTime(item.posterSource.expiresAt) > now))) errors.push("POSTER_SOURCE_INVALID");
      if (item.ticket_price !== void 0 && (!item.ticketPriceSource || item.priceVnd !== item.ticket_price || !(sourceTime(item.ticketPriceSource.checkedAt) <= now && sourceTime(item.ticketPriceSource.expiresAt) > now))) errors.push("TICKET_SOURCE_INVALID");
      if (item.source.goPath !== item.goPath || item.status === "AVAILABLE" !== Boolean(item.goPath)) errors.push("ACTION_STATUS");
      if (item.goPath) {
        const matches = links.filter((link) => link.goPath === item.goPath);
        if (!safeGo(item.goPath) || matches.length !== 1 || !entertainmentAction(matches[0].destination_url, { links, now, fixtureOnly: allowFixtures && snapshot.fixtureOnly }).href) errors.push("AFFILIATE_UNVERIFIED");
      }
    }
  }
  if (snapshot.bestCouponByBasket) for (const amount of BASKETS) for (const platform of PLATFORMS) {
    const cell = snapshot.bestCouponByBasket[amount][platform];
    const entries = [{ couponId: cell.couponId, discount_vnd: cell.discount_vnd }, ...cell.backupCoupons].filter((entry) => entry.couponId);
    if (cell.couponId === null && cell.discount_vnd !== 0 || entries.some((entry, i) => !Number.isSafeInteger(entry.discount_vnd) || entry.discount_vnd <= 0 || entry.discount_vnd > amount || i > 0 && entries[i - 1].discount_vnd < entry.discount_vnd) || new Set(entries.map((entry) => entry.couponId)).size !== entries.length || cell.paymentPromo && (!Number.isSafeInteger(cell.paymentPromo.discount_vnd) || cell.paymentPromo.discount_vnd > amount - cell.discount_vnd)) errors.push("BASKET_AMOUNT_INVALID");
  }
  if (snapshot.bestCouponByBasket && JSON.stringify(snapshot.bestCouponByBasket) !== JSON.stringify(refreshBasketTable(snapshot.bestCouponByBasket, snapshot.shelves))) errors.push("BASKET_COUPON_UNAVAILABLE");
  return { status: errors.length ? "FAIL" : "PASS", errors };
}
__name(validateSnapshot, "validateSnapshot");
function currentSnapshot(snapshot, { now = Date.now(), links = [] } = {}) {
  if (snapshot.community && (!Number.isSafeInteger(community_threshold_default.copies_24h) || community_threshold_default.copies_24h < 1 || snapshot.fixtureOnly || trafficDay(sourceTime(snapshot.generatedAt)) !== trafficDay(now) || now - sourceTime(snapshot.generatedAt) >= 36e5 || sourceTime(snapshot.generatedAt) > now)) {
    snapshot = { ...snapshot };
    delete snapshot.community;
  }
  const events = /* @__PURE__ */ new Map();
  for (const day of snapshot.rolling14DayJourney ?? []) for (const slot of day.timeSlots ?? [])
    if (!events.has(slot.eventId)) events.set(slot.eventId, {
      id: slot.eventId,
      platform: slot.platform,
      title: day.theme,
      theme: day.theme,
      status: "verified",
      verifiedAt: snapshot.generatedAt,
      start: slot.startsAt,
      end: slot.endsAt
    });
  for (const day of snapshot.rolling14DayJourney ?? []) for (const range of day.dateRanges ?? [])
    if (!events.has(range.eventId)) events.set(range.eventId, {
      id: range.eventId,
      platform: range.platform,
      title: range.title,
      status: "verified",
      verifiedAt: snapshot.generatedAt,
      datePrecision: "day",
      start: range.startsOn + "T00:00:00+07:00",
      end: new Date(sourceTime(range.endsOn + "T00:00:00+07:00") + 864e5).toISOString()
    });
  const current = { ...snapshot, ...snapshot.rolling14DayJourney ? { rolling14DayJourney: snapshot.fixtureOnly ? [] : rollingJourney([...events.values()], { now }) } : {}, shelves: snapshot.shelves.map((shelf) => {
    let items = snapshot.fixtureOnly ? [] : shelf.items.filter((item) => sourceTime(item.source.checkedAt) <= now && sourceTime(item.expiresAt) > now).map((item) => {
      const entry = links.find((link) => link.goPath === item.goPath);
      const goPath = entry && entertainmentAction(entry.destination_url, { links, now }).href || null;
      let dynamic = {};
      if (item.openingHours) {
        const valid = sourceTime(item.openingHours.checkedAt) <= now && sourceTime(item.openingHours.expiresAt) > now && validateHours(item.openingHours.schedule);
        const hours = valid ? evaluateHours(item.openingHours.schedule, now) : null;
        dynamic = { isOpenNow: hours?.openNow ?? null, closesAtLabel: hours?.closeAt ? new Intl.DateTimeFormat(
          "vi-VN",
          { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
        ).format(new Date(hours.closeAt)) : null };
      }
      if (item.nextShowtimes) dynamic.nextShowtimes = item.nextShowtimes.filter((time2) => sourceTime(time2) > now && sourceTime(time2) <= now + 864e5 && new Date(sourceTime(time2) + 7 * 36e5).toISOString().slice(0, 10) === new Date(now + 7 * 36e5).toISOString().slice(0, 10));
      if (item.decision?.code === "WAIT_FOR_SALE" && !(sourceTime(item.decision.waitForSale?.verifiedExpiresAt) > now))
        dynamic.decision = null;
      const visible = { ...item };
      if (shelf.id === "danang-cinemas" && (item.rating_age !== void 0 || item.nextShowtimes)) {
        delete visible.next_showtime;
        dynamic = { ...dynamic, ...cinemaFields(item, { now }) };
      }
      if (item.poster && !(sourceTime(item.posterSource?.expiresAt) > now)) {
        if (visible.image === item.poster) visible.image = null;
        delete visible.poster;
        delete visible.posterSource;
      }
      if (item.ticket_price !== void 0 && !(sourceTime(item.ticketPriceSource?.expiresAt) > now)) {
        visible.priceVnd = null;
        delete visible.ticket_price;
        delete visible.ticketPriceSource;
      }
      if (!goPath || !(sourceTime(item.ratingSource?.checkedAt) <= now && now - sourceTime(item.ratingSource?.checkedAt) < 72 * 36e5)) {
        delete visible.rating_avg;
        delete visible.review_count;
        delete visible.ratingSource;
      }
      if (!goPath || !(sourceTime(item.meta_fetched_at) <= now && now - sourceTime(item.meta_fetched_at) < 72 * 36e5)) {
        for (const key of ["rating", "rating_count", "sold", "freeship", "meta_fetched_at"]) delete visible[key];
      }
      return {
        ...visible,
        ...dynamic,
        goPath,
        source: { ...item.source, goPath },
        status: goPath ? "AVAILABLE" : "NEEDS_AFFILIATE",
        statusReason: goPath ? "AFFILIATE_CAPTURE_VERIFIED" : "Ch\u01B0a c\xF3 link affiliate \u0111\u01B0\u1EE3c x\xE1c minh"
      };
    }).filter((item) => shelf.id === "danang-cinemas" || !item.nextShowtimes || item.nextShowtimes.length);
    if (shelf.id === "danang-cinemas") items = orderCinemaFilms(items);
    items = items.map((item, index) => ({ ...item, rank: index + 1 }));
    return {
      ...shelf,
      items,
      status: items.length ? "READY" : "EMPTY",
      emptyReason: items.length ? null : shelf.emptyReason ?? "D\u1EEF li\u1EC7u \u0111\xE3 h\u1EBFt h\u1EA1n; \u0111ang ch\u1EDD ngu\u1ED3n m\u1EDBi"
    };
  }) };
  if (snapshot.under50k) {
    const items = current.shelves.filter((s) => ["deals", "books"].includes(s.id)).flatMap((s) => s.items);
    const ids = snapshot.under50k.filter((id) => items.some((item) => item.id === id && item.priceVnd > 0 && item.priceVnd < 5e4 && item.goPath));
    current.under50k = ids.length >= 8 ? ids : [];
  }
  if (snapshot.bestCouponByBasket) current.bestCouponByBasket = refreshBasketTable(snapshot.bestCouponByBasket, current.shelves);
  if (snapshot.assistantCombos) current.assistantCombos = currentAssistant(snapshot.assistantCombos, { now, links });
  if (snapshot.swipeDecks) {
    refreshSwipeCoupons(current, { now, links });
    current.swipeDecks = packageSwipeDecks(current, { now, links });
  }
  if (snapshot.copy) current.copy = {
    ...snapshot.copy,
    tips: snapshot.fixtureOnly ? [] : snapshot.copy.tips.filter((entry) => honestyGate(entry, { snapshot: current, links, now })),
    blockLeads: snapshot.fixtureOnly ? {} : Object.fromEntries(Object.entries(snapshot.copy.blockLeads).map(([id, entry]) => [id, currentLead(entry, { snapshot: current, links, now })]).filter(([, entry]) => entry))
  };
  if (current.community) {
    const entries = Object.entries(current.community).filter(([code]) => current.shelves.some((s) => s.id.startsWith("vouchers-") && s.items.some((item) => item.code === code && item.status === "AVAILABLE")));
    if (entries.length) current.community = Object.fromEntries(entries);
    else delete current.community;
  }
  return current;
}
__name(currentSnapshot, "currentSnapshot");

// lib/deeplink-factory.mjs
var DEEPLINK_CHANNELS = ["shopee", "tiktokshop", "tiki", "cellphones", "lazada"];
var junk = /^(utm_.+|fbclid|gclid|dclid|msclkid)$/i;
var held = /* @__PURE__ */ __name((reason) => ({ status: "HELD", reason, aff_link: null }), "held");
var wait = /* @__PURE__ */ __name((ms) => new Promise((resolve) => setTimeout(resolve, ms)), "wait");
function normalizeDestination(value, channel, config = campaign_permissions_default) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error("INVALID_SOURCE_URL");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) throw Error("INVALID_SOURCE_URL");
  const inferred = DEEPLINK_CHANNELS.find((key) => [config.channels[key]?.domain, "www." + config.channels[key]?.domain].includes(url.hostname));
  if (!inferred || channel && channel !== inferred) throw Error("UNKNOWN_OR_MISMATCHED_CHANNEL");
  if (/^\/api(?:\/|$)/i.test(url.pathname)) throw Error("SOURCE_IS_API_ENDPOINT");
  for (const key of [...url.searchParams.keys()]) if (junk.test(key)) url.searchParams.delete(key);
  url.hash = "";
  url.searchParams.sort();
  return { channel: inferred, url: url.href };
}
__name(normalizeDestination, "normalizeDestination");
function createDeeplinkFactory({
  config = campaign_permissions_default,
  templates = {},
  issuedLinks = [],
  cache = /* @__PURE__ */ new Map(),
  transport,
  fixtureOnly = false,
  intervalMs = 250,
  maxRetries = 2,
  sleep = wait,
  clock: clock2 = Date.now
} = {}) {
  if (!Number.isFinite(intervalMs) || intervalMs < 0 || !Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 3) throw Error("FACTORY_LIMIT_INVALID");
  let haltReason = null, lastRequest = null, queue = Promise.resolve();
  const usable = /* @__PURE__ */ __name((proof) => proof && proof.verified === true && typeof proof.source === "string" && proof.source.trim() && (proof.fixtureOnly !== true || fixtureOnly), "usable");
  async function one(value, channel) {
    if (haltReason) return held("BATCH_STOPPED_" + haltReason);
    let target;
    try {
      target = normalizeDestination(value, channel, config);
    } catch (error) {
      return held(error.message);
    }
    const policy = config.channels[target.channel];
    if (policy.campaign !== "APPROVED" || policy.publication !== "ALLOWED_WITH_GUARD") return held("CAMPAIGN_NOT_APPROVED");
    if (policy.link !== "ISSUED_LINK_REQUIRED") return held("LINK_NOT_PERMITTED");
    const witness = issuedLinks.find((entry) => {
      try {
        return usable(entry) && normalizeDestination(entry.url, target.channel, config).url === target.url;
      } catch {
        return false;
      }
    });
    const template = templates[target.channel];
    if (!witness && !usable(template)) return held("MISSING_LINK_TEMPLATE");
    let candidate = witness?.aff_link;
    if (!witness) {
      if (typeof template.url !== "string" || !template.url.includes("{url}") || /\{(?!url\}|publisherId\}|campaignId\})/.test(template.url)) return held("INVALID_LINK_TEMPLATE");
      candidate = template.url.replaceAll("{publisherId}", config.publisherId).replaceAll("{campaignId}", policy.campaignId).replaceAll("{url}", encodeURIComponent(target.url));
    }
    const check = /* @__PURE__ */ __name((link) => guardRecord({ platform: target.channel, product_url: target.url, aff_link: link }, { config }), "check");
    if (check(candidate).status !== "AVAILABLE") return held("INVALID_ISSUED_LINK_OR_TEMPLATE");
    const key = JSON.stringify([target, config.publisherId, policy.campaignId, candidate, witness?.source ?? template.source, fixtureOnly]);
    if (cache.has(key)) return { ...cache.get(key), cacheHit: true };
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const delay = lastRequest === null ? 0 : Math.max(0, intervalMs - (clock2() - lastRequest));
      if (delay > 0) await sleep(delay);
      lastRequest = clock2();
      let response;
      try {
        response = transport ? await transport({ ...target, campaignId: policy.campaignId, publisherId: config.publisherId, candidate }) : { status: 200, aff_link: candidate };
      } catch {
        response = { status: 0 };
      }
      const status = response?.status;
      if (status === 401 || status === 403) {
        haltReason = "HTTP_" + status;
        return held(haltReason);
      }
      if (status === 200) {
        if (check(response.aff_link).status !== "AVAILABLE") return held("INVALID_ISSUED_LINK");
        const result = {
          status: "READY",
          reason: null,
          ...target,
          aff_link: response.aff_link,
          cacheHit: false,
          fixtureOnly,
          publication: fixtureOnly ? "HELD_FIXTURE" : "HELD_REDIRECT_NOT_CHECKED",
          verification: "STRUCTURE_ONLY"
        };
        cache.set(key, result);
        return { ...result };
      }
      if (![0, 429].includes(status) && !(status >= 500 && status <= 599)) return held("ISSUER_HTTP_ERROR");
      if (attempt < maxRetries) await sleep(Math.min(5e3, Math.max(intervalMs, 100) * (attempt + 1)));
    }
    return held("ISSUER_RETRY_LIMIT");
  }
  __name(one, "one");
  function create(value, channel) {
    const result = queue.then(() => one(value, channel));
    queue = result.catch(() => {
    });
    return result;
  }
  __name(create, "create");
  return { create, async batch(rows) {
    const results = [];
    for (const row of rows) results.push(await create(typeof row === "string" ? row : row.url, row.channel));
    return { results, stopped: haltReason !== null, reason: haltReason };
  } };
}
__name(createDeeplinkFactory, "createDeeplinkFactory");

// lib/link-resolver.mjs
var hosts = {
  shopee: ["shopee.vn", "www.shopee.vn", "s.shopee.vn", "shope.ee"],
  tiktokshop: ["tiktok.com", "www.tiktok.com", "vt.tiktok.com", "vm.tiktok.com"],
  lazada: ["lazada.vn", "www.lazada.vn", "s.lazada.vn"],
  tiki: ["tiki.vn", "www.tiki.vn", "ti.ki"],
  cellphones: ["cellphones.com.vn", "www.cellphones.com.vn"]
};
var redirects = [301, 302, 303, 307, 308];
var need2 = /* @__PURE__ */ __name((ok, code) => {
  if (!ok) throw Error(code);
}, "need");
function safeURL(value, platform) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error("INVALID_URL");
  }
  need2(url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash && (platform ? hosts[platform] : Object.values(hosts).flat()).includes(url.hostname) && !/\/(?:api|login|signin|checkout|cart|oauth)(?:\/|$)/i.test(url.pathname), "UNSAFE_URL");
  return url;
}
__name(safeURL, "safeURL");
function identifyProduct(value) {
  const url = safeURL(value), platform = Object.keys(hosts).find((key) => hosts[key].includes(url.hostname));
  let itemId = null, shopId = null, variantId = null, match;
  if (platform === "shopee") {
    match = url.pathname.match(/(?:-i\.|\/product\/)(\d+)[./](\d+)\/?$/);
    if (match) [, shopId, itemId] = match;
  } else if (platform === "tiktokshop") {
    itemId = url.pathname.match(/\/(?:(?:view|shop)\/)?product\/(\d+)\/?$/)?.[1] ?? url.searchParams.get("product_id");
    shopId = url.searchParams.get("shop_id");
    if (itemId && !/^\d+$/.test(itemId) || shopId && !/^\d+$/.test(shopId)) throw Error("INVALID_URL");
  } else if (platform === "lazada") {
    match = url.pathname.match(/-i(\d+)(?:-s(\d+))?\.html$/);
    if (match) {
      itemId = match[1];
      variantId = match[2] ?? null;
    }
  } else if (platform === "tiki") itemId = url.pathname.match(/-p(\d+)\.html$/)?.[1] ?? null;
  else if (platform === "cellphones") itemId = url.pathname.match(/^\/([a-z0-9-]+)\.html$/)?.[1] ?? null;
  for (const key of [...url.searchParams.keys()])
    if (/^(?:utm_.+|fbclid|gclid|af_.+|affiliate_id|publisher_id|click_id|uls_trackid)$/i.test(key)) url.searchParams.delete(key);
  url.hostname = { shopee: "shopee.vn", tiktokshop: "www.tiktok.com", lazada: "www.lazada.vn", tiki: "tiki.vn", cellphones: "cellphones.com.vn" }[platform];
  url.searchParams.sort();
  return { platform, itemId, shopId, variantId, url: url.href };
}
__name(identifyProduct, "identifyProduct");
function sameProduct(left, right) {
  return left.platform === right.platform && left.itemId && left.itemId === right.itemId && left.shopId === right.shopId && left.variantId === right.variantId && new URL(left.url).search === new URL(right.url).search;
}
__name(sameProduct, "sameProduct");
async function expandProduct(value, { fetchImpl = fetch, signal } = {}) {
  const start = safeURL(value), platform = Object.keys(hosts).find((key) => hosts[key].includes(start.hostname));
  let current = start.href;
  const seen = /* @__PURE__ */ new Set();
  for (let i = 0; i < 7; i++) {
    safeURL(current, platform);
    need2(!seen.has(current), "REDIRECT_LOOP");
    seen.add(current);
    const response = await fetchImpl(current, { redirect: "manual", credentials: "omit", signal });
    await response.body?.cancel();
    if (response.status >= 200 && response.status < 300 || [401, 403, 429].includes(response.status)) {
      const product = identifyProduct(current);
      need2(product.itemId, "PRODUCT_REDIRECT_REQUIRED");
      return product;
    }
    need2(redirects.includes(response.status), "PRODUCT_REDIRECT_REQUIRED");
    need2(response.headers.get("location"), "REDIRECT_LOCATION_REQUIRED");
    current = new URL(response.headers.get("location"), current).href;
  }
  throw Error("REDIRECT_LIMIT");
}
__name(expandProduct, "expandProduct");
async function verifyAffiliate(record, { fetchImpl = fetch, signal, now = Date.now(), fixtureOnly = false } = {}) {
  need2(guardRecord(record, { now }).status === "AVAILABLE", "AFFILIATE_INVALID");
  let current = record.aff_link;
  const steps = [], seen = /* @__PURE__ */ new Set();
  for (let i = 0; i < 8; i++) {
    need2(affiliateHopAllowed(current, record.platform) && !seen.has(current), "UNSAFE_AFFILIATE_REDIRECT");
    seen.add(current);
    const response = await fetchImpl(current, { redirect: "manual", credentials: "omit", signal });
    const step = { url: current, status: response.status, location: null };
    steps.push(step);
    if (redirects.includes(response.status)) {
      await response.body?.cancel();
      need2(response.headers.get("location"), "REDIRECT_LOCATION_REQUIRED");
      step.location = new URL(response.headers.get("location"), current).href;
      current = step.location;
      continue;
    }
    need2(/text\/html/i.test(response.headers.get("content-type") ?? ""), "DESTINATION_CONTENT_REQUIRED");
    const reader = response.body?.getReader();
    let prefix = "", size = 0;
    try {
      while (reader && size < 8192) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        prefix += new TextDecoder().decode(value.slice(0, Math.max(0, 8192 - prefix.length)));
      }
    } finally {
      await reader?.cancel();
    }
    need2(!/\/(?:login|captcha|challenge)(?:\/|\?|$)/i.test(current) && !/captcha|cf-chl-|verify you are human|access denied|sign in to continue|log in to continue|<title[^>]*>[^<]*(?:login|sign in|đăng nhập)/i.test(prefix), "DESTINATION_BLOCKED");
    const result = {
      source_url: record.product_url,
      start_url: record.aff_link,
      final_url: current,
      affiliateEvidence: record.affiliateEvidence,
      status: "PASS",
      http_status: response.status,
      steps
    };
    need2(redirectResultPass(result, record.platform), "FINAL_TRACKING_REQUIRED");
    return {
      schema: "jayt-redirect-evidence-v1",
      channel: record.platform,
      checked_at: new Date(now).toISOString(),
      mode: fixtureOnly ? "FIXTURE" : "HOST",
      fixtureOnly,
      results: [result]
    };
  }
  throw Error("AFFILIATE_REDIRECT_LIMIT");
}
__name(verifyAffiliate, "verifyAffiliate");
function resolverCouponAction(coupon, { links = [], now = Date.now(), fixtureOnly = false } = {}) {
  const c = coupon?.classification;
  if (!c || coupon.id == null || !hosts[coupon.platform] || coupon.validation !== "PUBLISHED" || !copyGate(coupon.code) || !copyGate(coupon.terms ?? coupon.description ?? "") || coupon.optimizerStatus === "RECHECK_REQUIRED" || !fixtureOnly && (coupon.fixtureOnly || coupon.publication === "HELD_FIXTURE") || !(sourceTime(coupon.observed_at) <= now && now - sourceTime(coupon.observed_at) < 72 * 36e5 && sourceTime(coupon.not_before ?? coupon.starts_at) <= now && sourceTime(coupon.expires_at) > now && sourceTime(coupon.stop_display_at) > now) || !Number.isSafeInteger(c.minimum_spend) || c.minimum_spend < 0 || c.new_customer_only !== false || coupon.payment_method || !["shop", "toan_san"].includes(coupon.scope) || guardRecord(coupon, { now }).status !== "AVAILABLE" || !(discountAmount(c, Number.MAX_SAFE_INTEGER) > 0)) return null;
  const source = coupon.source_url ?? coupon.product_url;
  const action = entertainmentAction(source, { links, now, fixtureOnly });
  const entry = links.find((link) => link.goPath === action.href);
  return entry && entry.platform === coupon.platform && entry.aff_link === (coupon.aff_link ?? coupon.affiliate_url ?? coupon.affiliateUrl) ? action.href : null;
}
__name(resolverCouponAction, "resolverCouponAction");
function selectResolverCoupons(product, { coupons = [], links = [], now = Date.now(), fixtureOnly = false } = {}) {
  const amount = itemPrice(product), ranked = [];
  for (const coupon of coupons) {
    const c = coupon?.classification;
    const goPath = resolverCouponAction(coupon, { links, now, fixtureOnly });
    if (!goPath || coupon.platform !== product.platform || coupon.scope === "shop" && (!product.shopId || String(coupon.shop_id) !== product.shopId) || coupon.item_id != null && String(coupon.item_id) !== product.itemId || coupon.product_url && !matchesProduct(coupon.product_url, product) || c.all_categories !== true && !(typeof product.category === "string" && Array.isArray(c.categories) && c.categories.some((category) => typeof category === "string" && category.toLowerCase() === product.category.toLowerCase())) || amount && amount < c.minimum_spend) continue;
    const saving = amount ? discountAmount(c, amount) : null;
    if (amount && !(saving > 0)) continue;
    ranked.push({
      id: String(coupon.id),
      code: coupon.code,
      terms: coupon.terms ?? coupon.description,
      goPath,
      source: { goPath, checkedAt: coupon.observed_at },
      expiresAt: new Date(Math.min(sourceTime(coupon.expires_at), sourceTime(coupon.stop_display_at), sourceTime(coupon.observed_at) + 72 * 36e5)).toISOString(),
      minimumSpend: c.minimum_spend,
      discountValue: c.discount_value,
      discountPercentage: c.discount_percentage,
      maxDiscount: c.max_value,
      discountVnd: saving,
      conditional: !amount,
      rankingBasis: amount ? "VERIFIED_PRICE" : "CONDITIONS_ONLY",
      rankValue: saving ?? (c.kind === "AMOUNT" ? discountAmount(c, Number.MAX_SAFE_INTEGER) : null)
    });
  }
  ranked.sort((a, b) => (amount ? b.rankValue - a.rankValue : 0) || a.minimumSpend - b.minimumSpend || a.id.localeCompare(b.id));
  if (!amount) {
    const fixed = /* @__PURE__ */ new Map();
    for (const coupon of ranked) if (coupon.rankValue !== null) {
      if (!fixed.has(coupon.minimumSpend)) fixed.set(coupon.minimumSpend, { rows: [], index: 0 });
      fixed.get(coupon.minimumSpend).rows.push(coupon);
    }
    for (const group of fixed.values()) group.rows.sort((a, b) => b.rankValue - a.rankValue || a.id.localeCompare(b.id));
    for (let i = 0; i < ranked.length; i++) if (ranked[i].rankValue !== null) {
      const group = fixed.get(ranked[i].minimumSpend);
      ranked[i] = group.rows[group.index++];
    }
  }
  const seen = /* @__PURE__ */ new Set();
  return ranked.filter((coupon) => {
    const code = coupon.code.normalize("NFC").trim().toUpperCase();
    if (seen.has(code)) return false;
    seen.add(code);
    return true;
  }).slice(0, 3).map(({ rankValue, ...coupon }) => coupon);
}
__name(selectResolverCoupons, "selectResolverCoupons");
function matchesProduct(value, product) {
  try {
    return sameProduct(identifyProduct(value), product);
  } catch {
    return false;
  }
}
__name(matchesProduct, "matchesProduct");
async function resolveProduct(value, { bundle, fetchImpl = fetch, signal, now = Date.now(), fixtureOnly = false } = {}) {
  need2(bundle && (fixtureOnly || bundle.fixtureOnly !== true), "RESOLVER_DATA_REQUIRED");
  const product = await expandProduct(value, { fetchImpl, signal });
  const catalog = bundle.catalog ?? [];
  const known = catalog.find((row) => {
    try {
      return matchesProduct(row.product_url, product) && sourceTime(row.observed_at) <= now && now - sourceTime(row.observed_at) < 72 * 36e5 && sourceTime(row.expires_at) > now && (fixtureOnly || !row.fixtureOnly && row.publication !== "HELD_FIXTURE") && guardRecord(row, { now }).status === "AVAILABLE";
    } catch {
      return false;
    }
  });
  const links = bundle.links ?? [];
  const existing = links.find((link) => {
    try {
      return identifyProduct(link.destination_url).url === product.url && entertainmentAction(link.destination_url, { links, now, fixtureOnly }).href;
    } catch {
      return false;
    }
  });
  let entry = existing;
  if (!entry) {
    const witness = (bundle.issuedLinks ?? []).find((row) => {
      try {
        return row.verified === true && typeof row.source === "string" && row.source.trim() && (fixtureOnly || !row.fixtureOnly) && identifyProduct(row.url).url === product.url && guardRecord({
          platform: product.platform,
          product_url: product.url,
          aff_link: row.aff_link,
          affiliateEvidence: row.affiliateEvidence
        }, { now }).status === "AVAILABLE";
      } catch {
        return false;
      }
    });
    const factory = createDeeplinkFactory({ templates: bundle.templates, issuedLinks: bundle.issuedLinks, intervalMs: 0, maxRetries: 0, fixtureOnly });
    const issued = witness ? { status: "READY", aff_link: witness.aff_link, affiliateEvidence: witness.affiliateEvidence } : await factory.create(product.url, product.platform);
    need2(issued.status === "READY", issued.reason ?? "LINK_ISSUE_FAILED");
    const record = { platform: product.platform, product_url: product.url, aff_link: issued.aff_link, affiliateEvidence: issued.affiliateEvidence };
    const report = await verifyAffiliate(record, { fetchImpl, signal, now, fixtureOnly });
    entry = {
      platform: product.platform,
      destination_url: product.url,
      aff_link: issued.aff_link,
      affiliateEvidence: issued.affiliateEvidence,
      status: "verified",
      fixtureOnly,
      redirect_report: report
    };
  }
  const coupons = selectResolverCoupons(
    { ...product, ...known ? { observedPrice: itemPrice(known), category: known.category } : {} },
    { coupons: bundle.coupons, links, now, fixtureOnly }
  );
  return {
    status: coupons.length >= 2 ? "READY" : "PURCHASE_ONLY",
    product,
    entry,
    primaryCoupon: coupons[0] ?? null,
    backupCoupons: coupons.slice(1),
    couponStatus: coupons.length >= 2 ? "READY" : coupons.length ? "PRIMARY_ONLY" : "SOURCE_REFRESH_REQUIRED",
    message: coupons.length ? "M\xE3 c\xF9ng s\xE0n \xB7 Xem \u0111i\u1EC1u ki\u1EC7n" : "Xem \u01B0u \u0111\xE3i t\u1EA1i s\xE0n"
  };
}
__name(resolveProduct, "resolveProduct");
var marketplaceHosts = {
  "shope.ee": "shopee",
  "s.shopee.vn": "shopee",
  "shopee.vn": "shopee",
  "www.shopee.vn": "shopee",
  "vt.tiktok.com": "tiktokshop",
  "vm.tiktok.com": "tiktokshop",
  "tiktok.com": "tiktokshop",
  "www.tiktok.com": "tiktokshop",
  "s.lazada.vn": "lazada",
  "lazada.vn": "lazada",
  "www.lazada.vn": "lazada",
  "ti.ki": "tiki",
  "tiki.vn": "tiki",
  "www.tiki.vn": "tiki",
  "cellphones.com.vn": "cellphones",
  "www.cellphones.com.vn": "cellphones"
};
var marketplaceRedirects = /* @__PURE__ */ new Set([301, 302, 303, 307, 308]);
function marketplaceURL(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error("INVALID_LINK");
  }
  if (typeof value !== "string" || value.length > 4096 || url.protocol !== "https:" || url.username || url.password || url.port || !Object.hasOwn(marketplaceHosts, url.hostname) || /\/(?:api|login|signin|checkout|cart|oauth)(?:\/|$)/i.test(url.pathname)) throw Error("INVALID_LINK");
  url.hash = "";
  return { url, platform: marketplaceHosts[url.hostname] };
}
__name(marketplaceURL, "marketplaceURL");
function productIdentity(value) {
  const { url } = marketplaceURL(value), product = identifyProduct(url.href);
  if (!product.itemId) throw Error("PRODUCT_LINK_REQUIRED");
  return product;
}
__name(productIdentity, "productIdentity");
async function expandLink(value, { fetchImpl = globalThis.fetch, signal } = {}) {
  let { url, platform } = marketplaceURL(value);
  const visited = /* @__PURE__ */ new Set();
  for (let index = 0; index < 8; index++) {
    if (visited.has(url.href)) throw Error("REDIRECT_LOOP");
    visited.add(url.href);
    const response = await fetchImpl(url.href, { redirect: "manual", credentials: "omit", signal });
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!marketplaceRedirects.has(response.status)) {
      if (![401, 403, 429].includes(response.status) && (response.status < 200 || response.status >= 300)) throw Error("REDIRECT_HTTP_ERROR");
      return productIdentity(url.href);
    }
    if (!location) throw Error("REDIRECT_LOCATION_REQUIRED");
    const next = marketplaceURL(new URL(location, url).href);
    if (next.platform !== platform) throw Error("REDIRECT_PLATFORM_MISMATCH");
    url = next.url;
  }
  throw Error("REDIRECT_LIMIT");
}
__name(expandLink, "expandLink");
function registeredProduct(target, links, options) {
  const matches = links.filter((link) => {
    try {
      return productIdentity(link.destination_url).url === target.url;
    } catch {
      return false;
    }
  });
  if (matches.length !== 1) return null;
  return entertainmentAction(matches[0].destination_url, { ...options, links }).href ? matches[0] : null;
}
__name(registeredProduct, "registeredProduct");
async function verifyIssuedAffiliate(target, candidate, options = {}) {
  return verifyAffiliate({
    platform: target.platform,
    product_url: target.url,
    aff_link: candidate,
    affiliateEvidence: options.affiliateEvidence
  }, options);
}
__name(verifyIssuedAffiliate, "verifyIssuedAffiliate");
function resolveCoupons(target, { coupons = [], product, now = Date.now(), links = [], fixtureOnly = false } = {}) {
  const choices = selectResolverCoupons({ ...product, ...target }, { coupons, links, now, fixtureOnly }).map((coupon) => {
    const source = coupons.find((row) => String(row.id) === coupon.id);
    return { ...coupon, title: copyGate(source?.title) ? source.title : coupon.code, requiresConditions: coupon.conditional };
  });
  return { primaryCoupon: choices[0] ?? null, backupCoupons: choices.slice(1, 3) };
}
__name(resolveCoupons, "resolveCoupons");

// src/snapshot.js
function queueCommunity(request, env, ctx, event) {
  const task = recordCommunity(request, env, event).catch(() => console.warn("COMMUNITY_WRITE_UNAVAILABLE"));
  if (ctx?.waitUntil) {
    ctx.waitUntil(task);
    return;
  }
  return task;
}
__name(queueCommunity, "queueCommunity");
var json2 = /* @__PURE__ */ __name((value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
}), "json");
async function snapshotFetch(request, { now = Date.now(), data, routes, resolver, db, resolverEnabled = true, env, ctx } = {}) {
  const pathname = new URL(request.url).pathname;
  if (pathname !== "/studio-api/snapshot" && !pathname.startsWith("/go/snapshot-")) return null;
  if (request.method !== "GET") return json2({ error: "METHOD_NOT_ALLOWED" }, 405);
  if (!data) {
    try {
      const row = await db.prepare(SNAPSHOT_READ).first();
      ({ snapshot: data, routes, resolver } = JSON.parse(row.payload));
    } catch {
      return json2({ error: "SNAPSHOT_UNAVAILABLE" }, 503);
    }
  }
  if (!data || !Array.isArray(routes)) return json2({ error: "SNAPSHOT_HELD" }, 503);
  const url = new URL(request.url);
  if (routes.some((link) => !link || typeof link !== "object")) return json2({ error: "SNAPSHOT_HELD" }, 503);
  routes = snapshotRegistry(routes);
  if (url.pathname.startsWith("/go/snapshot-") && data.fixtureOnly !== true && resolver?.fixtureOnly !== true) {
    const links = snapshotRegistry(resolver?.links ?? []);
    const coupon = (resolver?.coupons ?? []).find((row) => resolverCouponAction(row, { links, now }) === url.pathname);
    if (coupon) {
      const link = links.find((row) => row.goPath === url.pathname);
      if (env) await queueCommunity(request, env, ctx, { couponId: coupon.platform + ":" + coupon.id, type: "go", now });
      return new Response(null, { status: 302, headers: { Location: link.aff_link, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    }
    if (links.some((link) => link.goPath === url.pathname) && !routes.some((link) => link.goPath === url.pathname))
      return json2({ error: "EXPIRED_OR_UNVERIFIED" }, 410);
  }
  const entry = routes.find((link) => link.goPath === url.pathname);
  if (url.pathname !== "/studio-api/snapshot" && !entry) return null;
  if (request.method !== "GET") return json2({ error: "METHOD_NOT_ALLOWED" }, 405);
  let current;
  try {
    data = { ...data, shelves: data.shelves.map((shelf) => ({ ...shelf, items: shelf.items.map((item2) => ({
      ...item2,
      goPath: snapshotGoPath(item2.goPath),
      source: { ...item2.source, goPath: snapshotGoPath(item2.source.goPath) }
    })) })) };
    current = currentSnapshot(data, { now, links: routes });
    if (validateSnapshot(current, site_snapshot_v1_schema_default, { now, links: routes }).status !== "PASS") return json2({ error: "SNAPSHOT_HELD" }, 503);
  } catch {
    return json2({ error: "SNAPSHOT_HELD" }, 503);
  }
  if (!entry) return json2({ ...current, resolverEnabled });
  const active = current.shelves.some((shelf) => shelf.items.some((item2) => item2.goPath === entry.goPath)) || Object.values(current.assistantCombos?.budgets ?? {}).some((cell) => cell.answer && [cell.answer.product.goPath, cell.answer.coupon.goPath].includes(entry.goPath)) || (current.assistantCombos?.tonight ?? []).some((combo) => combo.goPath === entry.goPath);
  if (!active || !entertainmentAction(entry.destination_url, { links: routes, now }).href) return json2({ error: "EXPIRED_OR_UNVERIFIED" }, 410);
  const item = current.shelves.flatMap((shelf) => shelf.items).find((item2) => item2.goPath === entry.goPath);
  const id = item?.id.startsWith(item.platform + ":") ? item.id.slice(item.platform.length + 1) : item?.id ?? entry.goPath;
  if (env) await queueTraffic(request, env, ctx, { kind: "click", platform: entry.platform, id, now });
  const couponItem = current.shelves.filter((shelf) => shelf.id.startsWith("vouchers-")).flatMap((shelf) => shelf.items).filter((item2) => item2.goPath === entry.goPath && item2.code);
  if (env && couponItem.length === 1) await queueCommunity(request, env, ctx, { couponId: couponItem[0].id, type: "go", now });
  return new Response(null, { status: 302, headers: { Location: entry.aff_link, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
__name(snapshotFetch, "snapshotFetch");

// src/resolver.js
var json3 = /* @__PURE__ */ __name((value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
}), "json");
var unavailable = /* @__PURE__ */ __name((error, status = 422) => json3({ status: "HELD", error, primaryCoupon: null, backupCoupons: [], message: "Xem m\xE3 theo s\xE0n" }, status), "unavailable");
var sourceReadiness = /* @__PURE__ */ __name((coupons, purchaseReady) => {
  const needsData = [
    ...!purchaseReady ? ["PRODUCT_AFFILIATE_SOURCE"] : [],
    ...!coupons.primaryCoupon ? ["PRIMARY_COUPON_SOURCE"] : [],
    ...!coupons.backupCoupons.length ? ["BACKUP_COUPON_SOURCE"] : []
  ];
  return { dataStatus: needsData.length ? "NEEDS_DATA" : "READY", needsData };
}, "sourceReadiness");
var RESOLVER_READ = "SELECT payload, expires_at FROM resolver_links WHERE id = ? LIMIT 1";
var RESOLVER_WRITE = "INSERT INTO resolver_links (id, expires_at, payload) VALUES (?, ?, ?)";
async function resolverFetch(request, env = {}, { now = Date.now(), bundle, fetchImpl = globalThis.fetch, fixtureOnly = false, ctx } = {}) {
  const url = new URL(request.url), go2 = /^\/go\/resolver-([a-f0-9-]{36})$/.exec(url.pathname);
  if (!go2 && !["/studio-api/resolve", "/studio-api/resolve-link"].includes(url.pathname)) return null;
  if (env.STUDIO_RESOLVER_ENABLED === "false") return unavailable("RESOLVER_DISABLED", 503);
  if (go2) {
    if (request.method !== "GET") return unavailable("METHOD_NOT_ALLOWED", 405);
    try {
      const row = await env.JAYT_DATA_DB.prepare(RESOLVER_READ).bind(go2[1]).first();
      if (!row || !((/^\d+$/.test(String(row.expires_at)) ? Number(row.expires_at) : Date.parse(row.expires_at)) > now)) return unavailable("LINK_EXPIRED", 410);
      const entry = JSON.parse(row.payload);
      if (entry.goPath !== url.pathname || !entertainmentAction(entry.destination_url, { links: [entry], now, fixtureOnly }).href) return unavailable("LINK_EXPIRED", 410);
      await queueTraffic(request, env, ctx, { kind: "click", platform: entry.platform, id: go2[1], now });
      return new Response(null, { status: 302, headers: { Location: entry.aff_link, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    } catch {
      return unavailable("LINK_UNAVAILABLE", 503);
    }
  }
  if (!["GET", "POST"].includes(request.method)) return unavailable("METHOD_NOT_ALLOWED", 405);
  const controller = new AbortController();
  let timer;
  const work = /* @__PURE__ */ __name(async () => {
    try {
      let value = url.searchParams.get("url");
      if (request.method === "POST") {
        if (Number(request.headers.get("content-length")) > 8192) return unavailable("INVALID_LINK", 413);
        const reader = request.body?.getReader();
        let size = 0, chunks = [];
        if (!reader) return unavailable("INVALID_LINK");
        for (; ; ) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.length;
          if (size > 8192) {
            await reader.cancel();
            return unavailable("INVALID_LINK", 413);
          }
          chunks.push(part.value);
        }
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        value = JSON.parse(new TextDecoder().decode(bytes)).url;
      }
      const targetPromise = expandLink(value, { fetchImpl, signal: controller.signal });
      const load = Promise.resolve().then(async () => bundle ?? JSON.parse((await env.JAYT_DATA_DB.prepare(SNAPSHOT_READ).first()).payload));
      const [target, stored] = await Promise.all([targetPromise, load]);
      if (controller.signal.aborted) return unavailable("RESOLVER_TIMEOUT", 504);
      if (stored.snapshot.fixtureOnly && !fixtureOnly) return unavailable("SNAPSHOT_HELD", 503);
      const resolver = stored.resolver ?? {};
      const links = snapshotRegistry([...new Map([...stored.routes ?? [], ...resolver.links ?? []].map((link) => [link.goPath, link])).values()]);
      const snapshot = fixtureOnly && stored.snapshot.fixtureOnly ? stored.snapshot : currentSnapshot(stored.snapshot, { now, links });
      if (validateSnapshot(snapshot, site_snapshot_v1_schema_default, { now, links, allowFixtures: fixtureOnly }).status !== "PASS") return unavailable("SNAPSHOT_HELD", 503);
      const product = (resolver.products ?? resolver.catalog ?? []).find((row) => {
        try {
          return productIdentity(row.product_url).url === target.url && row.platform === target.platform && (fixtureOnly || row.fixtureOnly !== true && row.publication !== "HELD_FIXTURE") && Number.isSafeInteger(row.price_vnd) && row.price_vnd > 0 && snapshot.shelves.some((shelf) => !shelf.id.startsWith("vouchers-") && shelf.items.some((item) => item.id === target.platform + ":" + row.id && item.status === "AVAILABLE" && item.priceVnd === row.price_vnd && links.some((link) => link.goPath === item.goPath && link.destination_url === target.url))) && Date.parse(row.observed_at) <= now && now - Date.parse(row.observed_at) < 72 * 36e5;
        } catch {
          return false;
        }
      });
      const coupons = resolveCoupons(target, { snapshot, links, coupons: resolver.coupons, product, now, fixtureOnly });
      const activePaths = new Set(snapshot.shelves.flatMap((shelf) => shelf.items.map((item) => item.goPath)));
      for (const cell of Object.values(snapshot.assistantCombos?.budgets ?? {})) if (cell.answer)
        for (const row of [cell.answer.product, cell.answer.coupon]) activePaths.add(row.goPath);
      for (const combo of snapshot.assistantCombos?.tonight ?? []) activePaths.add(combo.goPath);
      const existing = registeredProduct(target, snapshotRegistry(stored.routes ?? []).filter((link) => activePaths.has(link.goPath)), { now, fixtureOnly });
      let goPath = existing?.goPath;
      if (!goPath) {
        const registered = registeredProduct(target, links, { now, fixtureOnly });
        let entry;
        if (registered) entry = { ...registered };
        else {
          const factory = createDeeplinkFactory({
            templates: resolver.templates,
            issuedLinks: resolver.issuedLinks,
            fixtureOnly,
            intervalMs: 0,
            maxRetries: 0
          });
          const witness = (resolver.issuedLinks ?? []).find((row) => {
            try {
              return row.verified === true && typeof row.source === "string" && row.source.trim() && (fixtureOnly || row.fixtureOnly !== true) && productIdentity(row.url).url === target.url && guardRecord({
                platform: target.platform,
                product_url: target.url,
                aff_link: row.aff_link,
                affiliateEvidence: row.affiliateEvidence
              }, { now }).status === "AVAILABLE";
            } catch {
              return false;
            }
          });
          const issued = witness ? { status: "READY", aff_link: witness.aff_link, affiliateEvidence: witness.affiliateEvidence } : await factory.create(target.url, target.platform);
          if (issued.status !== "READY") {
            return json3({
              status: "HELD",
              error: issued.reason,
              ...target,
              url: void 0,
              goPath: null,
              purchaseTarget: null,
              priceVnd: null,
              ...coupons,
              ...sourceReadiness(coupons, false),
              message: "Xem m\xE3 theo s\xE0n"
            }, 422);
          }
          const report = await verifyIssuedAffiliate(target, issued.aff_link, { fetchImpl, signal: controller.signal, now, fixtureOnly, affiliateEvidence: issued.affiliateEvidence });
          entry = {
            platform: target.platform,
            destination_url: target.url,
            aff_link: issued.aff_link,
            affiliateEvidence: issued.affiliateEvidence,
            status: "verified",
            fixtureOnly,
            redirect_report: report
          };
        }
        if (controller.signal.aborted) return unavailable("RESOLVER_TIMEOUT", 504);
        const id = crypto.randomUUID();
        goPath = "/go/resolver-" + id;
        entry.goPath = goPath;
        if (!entertainmentAction(target.url, { links: [entry], now, fixtureOnly }).href) return unavailable("AFFILIATE_NOT_VERIFIED");
        const saved = await env.JAYT_DATA_DB.prepare(RESOLVER_WRITE).bind(id, new Date(now + 36e5).toISOString(), JSON.stringify(entry)).run();
        if (saved?.success === false) return unavailable("LINK_STORE_UNAVAILABLE", 503);
        if (controller.signal.aborted) return unavailable("RESOLVER_TIMEOUT", 504);
      }
      return json3({
        status: coupons.primaryCoupon && coupons.backupCoupons.length ? "READY" : "PURCHASE_ONLY",
        couponStatus: coupons.primaryCoupon ? coupons.backupCoupons.length ? "READY" : "PRIMARY_ONLY" : "SOURCE_REFRESH_REQUIRED",
        platform: target.platform,
        itemId: target.itemId,
        shopId: target.shopId,
        goPath,
        purchaseTarget: "PRODUCT",
        priceVnd: product?.price_vnd ?? null,
        ...coupons,
        ...sourceReadiness(coupons, true),
        message: "Mua t\u1EA1i s\xE0n \xB7 Xem \u0111i\u1EC1u ki\u1EC7n m\xE3"
      });
    } catch (error) {
      const code = /^[A-Z_]{3,60}$/.test(error?.message ?? "") ? error.message : "RESOLVER_UNAVAILABLE";
      return unavailable(code, controller.signal.aborted ? 504 : 422);
    }
  }, "work");
  try {
    return await Promise.race([work(), new Promise((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(unavailable("RESOLVER_TIMEOUT", 504));
      }, 1300);
    })]);
  } finally {
    clearTimeout(timer);
  }
}
__name(resolverFetch, "resolverFetch");

// lib/coupon-votes.mjs
var VOTE_TYPES = ["report_dead", "used_success"];
var COUPON_VOTE_WRITE = `INSERT OR IGNORE INTO coupon_votes
 (id, coupon_id, platform, type, created_at) VALUES (?, ?, ?, ?, ?)`;

// src/coupon-votes.js
var reply = /* @__PURE__ */ __name((status) => new Response(null, { status, headers: { "Cache-Control": "no-store" } }), "reply");
async function couponVotesFetch(request, env, { now = Date.now() } = {}) {
  const url = new URL(request.url);
  if (url.pathname !== "/studio-api/coupon-vote") return null;
  if (request.method !== "POST") return reply(405);
  if (request.headers.get("Origin") !== url.origin || Number(request.headers.get("Content-Length") ?? 0) > 512) return reply(403);
  if (env?.COUPON_VOTES_DISABLED === "1" || !env?.JAYT_DATA_DB) return reply(503);
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 512) return reply(413);
    body = JSON.parse(raw);
  } catch {
    return reply(400);
  }
  if (!body || Object.keys(body).some((key) => !["eventId", "couponId", "type"].includes(key)) || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(body.eventId ?? "") || typeof body.couponId !== "string" || body.couponId.length > 250 || !VOTE_TYPES.includes(body.type)) return reply(400);
  try {
    const db = env.JAYT_DATA_DB, row = await db.prepare(SNAPSHOT_READ).first();
    const { snapshot } = JSON.parse(row.payload);
    if (snapshot.fixtureOnly) return reply(409);
    const item = snapshot.shelves.filter((shelf) => shelf.id.startsWith("vouchers-")).flatMap((shelf) => shelf.items).find((item2) => item2.id === body.couponId && item2.status === "AVAILABLE" && PLATFORMS.includes(item2.platform) && Date.parse(item2.source?.checkedAt) <= now && Date.parse(item2.expiresAt) > now);
    if (!item || !item.code || !item.id.startsWith(item.platform + ":")) return reply(409);
    await db.prepare(COUPON_VOTE_WRITE).bind(
      body.eventId.toLowerCase(),
      item.id.slice(item.platform.length + 1),
      item.platform,
      body.type,
      new Date(now).toISOString()
    ).run();
    return reply(204);
  } catch {
    return reply(503);
  }
}
__name(couponVotesFetch, "couponVotesFetch");

// src/resolve.js
var json4 = /* @__PURE__ */ __name((body, status = 200) => new Response(JSON.stringify(body), { status, headers: {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
} }), "json");
var RESOLVER_READ2 = "SELECT payload FROM resolver_links WHERE id = ? AND expires_at > ? LIMIT 1";
var RESOLVER_WRITE2 = "INSERT INTO resolver_links (id, expires_at, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET expires_at = excluded.expires_at, payload = excluded.payload WHERE excluded.expires_at >= resolver_links.expires_at";
async function resolverFetch2(request, env = {}, { now = Date.now(), fetchImpl = fetch, fixtureOnly = false, linkCache = globalThis.caches?.default } = {}) {
  const url = new URL(request.url), go2 = /^\/go\/resolve-([a-f0-9]{40})$/.exec(url.pathname);
  if (url.pathname !== "/studio-api/resolve" && !url.pathname.startsWith("/go/resolve-")) return null;
  if (String(env.STUDIO_RESOLVER_ENABLED ?? "true") === "false") return json4({ error: "RESOLVER_DISABLED" }, 503);
  if (url.pathname.startsWith("/go/resolve-") && !go2) return json4({ error: "LINK_NOT_FOUND" }, 404);
  if (!(go2 ? ["GET", "HEAD"] : ["GET", "POST"]).includes(request.method)) return json4({ error: "METHOD_NOT_ALLOWED" }, 405);
  if (!env.JAYT_DATA_DB) return json4({ error: "SNAPSHOT_UNAVAILABLE" }, 503);
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(json4({ error: "RESOLVE_TIMEOUT", message: "Th\u1EED l\u1EA1i link sau \xEDt ph\xFAt" }, 504));
    }, 1400);
  });
  const work = /* @__PURE__ */ __name(async () => {
    const db = env.JAYT_DATA_DB;
    if (go2) {
      const cached = await linkCache?.match(new URL("/_resolver/" + go2[1], url.origin).href);
      const stored = cached ? await cached.json() : null;
      const binding = stored && sourceTime(stored.expiresAt) > now ? stored : null;
      const row2 = binding ? null : await db.prepare(RESOLVER_READ2).bind(go2[1], new Date(now).toISOString()).first();
      if (!binding && !row2) return json4({ error: "LINK_EXPIRED" }, 410);
      const entry2 = binding?.entry ?? JSON.parse(row2.payload);
      if (!entertainmentAction(entry2.destination_url, { links: [entry2], now, fixtureOnly }).href) return json4({ error: "LINK_UNVERIFIED" }, 410);
      return new Response(null, { status: 302, headers: { Location: entry2.aff_link, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    }
    let value = url.searchParams.get("url");
    if (request.method === "POST") {
      if (!/application\/json/i.test(request.headers.get("content-type") ?? "")) return json4({ error: "JSON_REQUIRED" }, 415);
      const reader = request.body?.getReader();
      let body = "", size = 0;
      try {
        while (reader) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 4096) return json4({ error: "LINK_TOO_LONG" }, 413);
          body += new TextDecoder().decode(part.value);
        }
      } finally {
        await reader?.cancel();
      }
      try {
        value = JSON.parse(body).url;
      } catch {
        return json4({ error: "INVALID_JSON" }, 400);
      }
    }
    if (typeof value !== "string" || value.length > 2048) return json4({ error: "INVALID_URL" }, 400);
    if (!linkCache) return json4({ error: "RESOLVER_CACHE_UNAVAILABLE" }, 503);
    const row = await db.prepare(SNAPSHOT_READ).first();
    const published = JSON.parse(row?.payload ?? "null");
    if (!published?.resolver || !published.snapshot || !fixtureOnly && published.snapshot.fixtureOnly || !(sourceTime(published.snapshot.generatedAt) <= now && now - sourceTime(published.snapshot.generatedAt) < 72 * 36e5))
      return json4({ error: "SNAPSHOT_UNAVAILABLE" }, 503);
    const result = await resolveProduct(value.trim(), { bundle: published.resolver, fetchImpl, now, fixtureOnly, signal: controller.signal });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(result.product.url + "\n" + result.entry.aff_link));
    const id = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 40);
    const goPath = "/go/resolve-" + id, entry = { ...result.entry, goPath };
    const expiresAt = new Date(Math.min(now + 36e5, sourceTime(entry.redirect_report.checked_at) + 7 * 864e5)).toISOString();
    if (controller.signal.aborted) return json4({ error: "RESOLVE_TIMEOUT" }, 504);
    const saved = await db.prepare(RESOLVER_WRITE2).bind(id, expiresAt, JSON.stringify(entry)).run();
    if (saved?.success === false) return json4({ error: "LINK_STORE_UNAVAILABLE" }, 503);
    if (controller.signal.aborted) return json4({ error: "RESOLVE_TIMEOUT" }, 504);
    await linkCache.put(new URL("/_resolver/" + id, url.origin).href, new Response(
      JSON.stringify({ entry, expiresAt }),
      { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + Math.max(1, Math.floor((sourceTime(expiresAt) - now) / 1e3)) } }
    ));
    return json4({
      schema: "jayt-link-result-v1",
      status: result.status,
      platform: result.product.platform,
      itemId: result.product.itemId,
      shopId: result.product.shopId,
      goPath,
      source: { goPath, checkedAt: entry.redirect_report.checked_at },
      expiresAt,
      primaryCoupon: result.primaryCoupon,
      backupCoupons: result.backupCoupons,
      couponStatus: result.couponStatus,
      message: result.message
    });
  }, "work");
  try {
    return await Promise.race([work(), timeout]);
  } catch (error) {
    const code = /^[A-Z][A-Z_0-9]{2,65}$/.test(error?.message ?? "") ? error.message : "RESOLVE_FAILED";
    return json4({ error: code, message: "Ki\u1EC3m tra link ho\u1EB7c th\u1EED l\u1EA1i sau" }, code === "INVALID_URL" || code === "UNSAFE_URL" ? 400 : 422);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
__name(resolverFetch2, "resolverFetch");

// src/index.js
async function runAllScheduled(env, options = {}) {
  const coupons = await Promise.allSettled([runScheduled(env, options)]);
  const prices = await Promise.allSettled([runTikiPrices(env, options)]);
  const failures = [...coupons, ...prices].filter((result) => result.status === "rejected");
  if (failures.length) throw new AggregateError(failures.map((result) => result.reason), "SCHEDULED_STORAGE_FAILED");
  return { coupons: coupons[0], prices: prices[0] };
}
__name(runAllScheduled, "runAllScheduled");
async function runScheduled(env, options = {}) {
  const now = options.now || Date.now;
  const startedAt = new Date(now()).toISOString();
  let payload;
  try {
    const batch = await collect(env, options);
    ({ payload } = await normalize(batch, now()));
    const guard = guardFeed(payload.records, { now: now() });
    if (guard.status === "HELD") {
      const held2 = new Set(guard.held.map((row) => row.index));
      payload.records = payload.records.filter((_row, index) => !held2.has(index));
      payload.counts.COPY_CODE = payload.records.length;
      payload.guard = guard;
      if (!payload.records.length) return { status: "HELD", reason: "AFFILIATE_AND_TRUTH_GUARD", guard, records: 0, writes: 0 };
    }
  } catch (error) {
    // 11/12 M3: UNEXPECTED khong noi gi; ghi kem ten loi + 60 ky tu dau (chi chu, so, dau cach) de truy goc.
    const code = /^[A-Z][A-Z0-9_]{2,59}$/.test(error?.message || "") ? error.message : "UNEXPECTED:" + String(error?.name || "Error").replace(/[^A-Za-z]/g, "").slice(0, 20) + ":" + String(error?.message || "").replace(/[^A-Za-z0-9 _.-]/g, " ").slice(0, 60);
    return saveFailure(env.JAYT_DATA_DB, startedAt, new Date(now()).toISOString(), code);
  }
  return saveSnapshot(env.JAYT_DATA_DB, payload, startedAt, new Date(now()).toISOString());
}
__name(runScheduled, "runScheduled");
var index_default = {
  scheduled(_event, env, ctx) {
    ctx.waitUntil(runAllScheduled(env));
  },
  async fetch(request, env, ctx) {
    if (request) {
      if (new URL(request.url).pathname.startsWith("/go/resolve-")) {
        const legacy = await resolverFetch2(request, env || {});
        if (legacy) return legacy;
      }
      const couponVote = await couponVotesFetch(request, env);
      if (couponVote) return couponVote;
      const resolver = await resolverFetch(request, env || {}, { ctx });
      if (resolver) return resolver;
      const traffic = await trafficFetch(request, env);
      if (traffic) return traffic;
      const snapshot = await snapshotFetch(request, { db: env?.JAYT_DATA_DB, env, ctx, resolverEnabled: String(env?.STUDIO_RESOLVER_ENABLED ?? "true") !== "false" });
      if (snapshot) return snapshot;
      const discovery = await discoveryFetch(request, env || {}, { ctx });
      if (discovery) return discovery;
    }
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
  }
};
export {
  index_default as default,
  runAllScheduled,
  runScheduled
};
