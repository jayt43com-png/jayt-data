// Cloudflare Worker chuyển tiếp yêu cầu GET công khai cho các nguồn F&B bị chặn IP GitHub.
// Quy tắc an toàn: bắt buộc Bearer token, chỉ cho phép hostname trong danh sách cho phép,
// chặn tuyệt đối host rút gọn tiếp thị và KHÔNG vượt captcha.

export const ALLOWED_HOSTS = new Set([
  'bhdstar.vn',
  'www.bhdstar.vn',
  'lottecinemavn.com',
  'www.lottecinemavn.com',
  'cgv.vn',
  'www.cgv.vn',
  'highlandscoffee.com.vn',
  'www.highlandscoffee.com.vn',
  'jollibee.com.vn',
  'www.jollibee.com.vn',
  'dominos.vn',
  'www.dominos.vn',
  'sumobbq.com.vn',
  'www.sumobbq.com.vn',
  'vincom.com.vn',
  'www.vincom.com.vn',
]);

const BLOCKED_AFFILIATE_HOSTS = [
  'isclix.com',
  'accesstrade.vn',
  'accesstrade.com.vn',
  'masoffer.com',
  'masoffer.net',
  'ecomobi.com',
  'adpia.vn',
  'invol.co',
  'skimresources.com',
  'bit.ly',
  'bitly.com',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'rb.gy',
  'cutt.ly',
  'shorturl.at',
  'rebrand.ly',
  'ow.ly',
  'is.gd',
  's.id',
  'rutgon.com.vn',
  'shp.ee',
  's.shopee.vn',
  's.lazada.vn',
  'vt.tiktok.com',
];

const CHALLENGE_RE = /cf-challenge|\/cdn-cgi\/challenge-platform|<title[^>]*>\s*(?:Just a moment|Attention Required|Access [Dd]enied|Are you a robot|Verify you are human)|captcha-delivery|Please verify you are a human/i;

function isPrivateOrLocalHost(hostname) {
  const raw = String(hostname ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!raw) return true;
  if (
    raw === 'localhost' ||
    raw.endsWith('.localhost') ||
    raw.endsWith('.local') ||
    raw.endsWith('.internal') ||
    raw.endsWith('.home.arpa') ||
    (!raw.includes('.') && !raw.includes(':'))
  ) {
    return true;
  }
  if (raw.includes(':')) return true;
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(raw)) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(raw);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    ) {
      return true;
    }
  }
  return false;
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a ?? ''));
  const bb = enc.encode(String(b ?? ''));
  const len = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function buildAllowedSet(env) {
  const allowed = new Set(ALLOWED_HOSTS);
  const extra = String(env?.EXTRA_ALLOWED_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const h of extra) allowed.add(h);
  return allowed;
}

export function isAllowedTargetUrl(rawUrl, env = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLocalHost(host)) {
    return false;
  }
  const cleanHost = host.replace(/^www\./, '');
  if (BLOCKED_AFFILIATE_HOSTS.some((b) => cleanHost === b || cleanHost.endsWith(`.${b}`))) {
    return false;
  }
  const allowed = buildAllowedSet(env);
  return allowed.has(host) || allowed.has(cleanHost);
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      status: 405,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }

  const expectedToken = env?.RELAY_TOKEN;
  if (!expectedToken) {
    return new Response(JSON.stringify({ ok: false, error: 'Relay token not configured' }), {
      status: 500,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
  const authHeader = request.headers.get('authorization') || '';
  if (!timingSafeEqualStr(authHeader, `Bearer ${expectedToken}`)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }

  const reqUrl = new URL(request.url);
  const targetUrl = reqUrl.searchParams.get('url') || '';
  if (!isAllowedTargetUrl(targetUrl, env)) {
    return new Response(JSON.stringify({ ok: false, error: 'Target host not allowed' }), {
      status: 403,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }

  const timeoutMs = Math.min(20000, Math.max(1000, Number.parseInt(String(env?.FETCH_TIMEOUT_MS || '15000'), 10) || 15000));
  let currentUrl = targetUrl;
  for (let hop = 0; hop <= 5; hop += 1) {
    let upstream;
    try {
      upstream = await fetchImpl(currentUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; JayTDealBot/1.0; +https://jayt43.com)',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'vi-VN,vi;q=0.9',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      return new Response(JSON.stringify({ ok: false, error: isTimeout ? 'Upstream timeout' : 'Upstream fetch failed' }), {
        status: isTimeout ? 504 : 502,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }

    if (upstream.status >= 300 && upstream.status < 400) {
      const loc = upstream.headers.get('location');
      if (!loc) break;
      let nextUrl;
      try {
        nextUrl = new URL(loc, currentUrl).href;
      } catch {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid redirect Location' }), {
          status: 502,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      if (!isAllowedTargetUrl(nextUrl, env)) {
        return new Response(JSON.stringify({ ok: false, error: 'Redirect target not allowed' }), {
          status: 403,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      currentUrl = nextUrl;
      continue;
    }

    let body;
    try {
      body = (await upstream.text()).slice(0, 3_000_000);
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Upstream body read failed' }), {
        status: 502,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }
    const blocked =
      CHALLENGE_RE.test(body.slice(0, 40000)) ||
      ((upstream.status === 403 || upstream.status === 429 || upstream.status === 503) && body.length < 15000);
    if (blocked) {
      return new Response(
        JSON.stringify({ ok: false, blocked: true, upstream_status: upstream.status }),
        {
          status: 451,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-relay-blocked': '1',
            'x-relay-upstream-status': String(upstream.status),
            'x-relay-final-url': currentUrl,
          },
        }
      );
    }

    return new Response(body, {
      status: 200,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'text/html; charset=utf-8',
        'x-relay-blocked': '0',
        'x-relay-upstream-status': String(upstream.status),
        'x-relay-final-url': currentUrl,
      },
    });
  }

  return new Response(JSON.stringify({ ok: false, error: 'Too many redirects' }), {
    status: 502,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
