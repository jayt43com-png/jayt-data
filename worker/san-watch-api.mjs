import {
  DEFAULT_M6_CONFIG,
  generateAnonymousDeviceId,
  generateWatchId,
  isValidDeviceId,
  isValidWatchId,
  mergeM6Config,
  validateWatchInput
} from '../lib/san-m6-watch-core.mjs';

const WATCH_ROUTE_PREFIX = '/api/san/watch';

function buildHeaders(corsOrigin) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': corsOrigin || '*',
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-allow-headers': 'Content-Type, X-JayT-Device-Id'
  };
}

function jsonResponse(body, status = 200, corsOrigin = '*') {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildHeaders(corsOrigin)
  });
}

function getAffectedChanges(runResult) {
  if (!runResult || typeof runResult !== 'object') return 0;
  if (runResult.meta && typeof runResult.meta.changes === 'number') {
    return runResult.meta.changes;
  }
  if (typeof runResult.changes === 'number') {
    return runResult.changes;
  }
  return 0;
}

export async function handleSanWatchRequest(request, env, options = {}) {
  const cfg = mergeM6Config(options.config ?? DEFAULT_M6_CONFIG);
  const corsOrigin = options.corsOrigin ?? env?.CORS_ORIGIN ?? '*';
  const nowDate = options.now instanceof Date ? options.now : new Date();
  const nowIso = nowDate.toISOString();

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (pathname !== WATCH_ROUTE_PREFIX && !pathname.startsWith(`${WATCH_ROUTE_PREFIX}/`)) {
    return jsonResponse({ ok: false, error: 'Đường dẫn API không tồn tại' }, 404, corsOrigin);
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildHeaders(corsOrigin) });
  }

  const db = env?.DB;
  if (!db || typeof db.prepare !== 'function') {
    return jsonResponse(
      { ok: false, error: 'Dịch vụ lưu mục canh tạm thời chưa sẵn sàng' },
      503,
      corsOrigin
    );
  }

  const headerDeviceId = request.headers.get('x-jayt-device-id')?.trim() || '';

  try {
    if (request.method === 'GET' && pathname === WATCH_ROUTE_PREFIX) {
      if (!isValidDeviceId(headerDeviceId)) {
        return jsonResponse(
          { ok: false, error: 'Thiếu hoặc sai mã thiết bị ẩn danh' },
          400,
          corsOrigin
        );
      }

      const listRes = await db
        .prepare(
          `SELECT id, platform, item_key, source_url, item_title, target_price, status,
                  matched_price, matched_session_id, matched_url, matched_at,
                  created_at, updated_at, expires_at
           FROM san_watch
           WHERE device_id = ? AND status IN ('watching', 'hit') AND expires_at > ?
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .bind(headerDeviceId, nowIso, cfg.maxWatchesPerDevice)
        .all();

      const items = Array.isArray(listRes?.results) ? listRes.results : [];
      return jsonResponse({ ok: true, items }, 200, corsOrigin);
    }

    if (request.method === 'POST' && pathname === WATCH_ROUTE_PREFIX) {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse(
          { ok: false, error: 'Nội dung gửi lên không phải JSON hợp lệ' },
          400,
          corsOrigin
        );
      }

      const validated = validateWatchInput(body, cfg);
      if (!validated.ok) {
        return jsonResponse({ ok: false, error: validated.error }, validated.status, corsOrigin);
      }

      let deviceId = null;
      let generatedNewDevice = false;
      if (headerDeviceId) {
        if (!isValidDeviceId(headerDeviceId)) {
          return jsonResponse(
            { ok: false, error: 'Mã thiết bị ẩn danh trong tiêu đề không hợp lệ' },
            400,
            corsOrigin
          );
        }
        deviceId = headerDeviceId;
      } else if (validated.data.device_id) {
        deviceId = validated.data.device_id;
      } else {
        deviceId = generateAnonymousDeviceId(options.randomBytesFn);
        generatedNewDevice = true;
      }

      const expiresIso = new Date(
        nowDate.getTime() + validated.data.ttl_days * 24 * 60 * 60 * 1000
      ).toISOString();

      const existing = await db
        .prepare(
          `SELECT id, device_id, platform, item_key, source_url, item_title, target_price,
                  status, created_at, updated_at, expires_at
           FROM san_watch
           WHERE device_id = ? AND item_key = ? AND status = 'watching'
           LIMIT 1`
        )
        .bind(deviceId, validated.data.item_key)
        .first();

      const shortLinkHint = validated.data.is_short_link
        ? 'Liên kết rút gọn có thể khó khớp tự động với giá trong phiên live. Bạn nên dán liên kết sản phẩm đầy đủ để theo dõi chính xác hơn'
        : null;

      if (existing && existing.id) {
        await db
          .prepare(
            `UPDATE san_watch
             SET source_url = ?, item_title = ?, target_price = ?, updated_at = ?, expires_at = ?
             WHERE id = ? AND device_id = ? AND status = 'watching'`
          )
          .bind(
            validated.data.source_url,
            validated.data.item_title,
            validated.data.target_price,
            nowIso,
            expiresIso,
            existing.id,
            deviceId
          )
          .run();

        return jsonResponse(
          {
            ok: true,
            updated: true,
            device_id: deviceId,
            device_id_created: generatedNewDevice,
            message: 'Đã cập nhật giá mục tiêu cho mục canh này',
            hint: shortLinkHint,
            watch: {
              id: existing.id,
              platform: validated.data.platform,
              item_key: validated.data.item_key,
              source_url: validated.data.source_url,
              item_title: validated.data.item_title,
              target_price: validated.data.target_price,
              status: 'watching',
              created_at: existing.created_at,
              updated_at: nowIso,
              expires_at: expiresIso
            }
          },
          200,
          corsOrigin
        );
      }

      const countRow = await db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM san_watch
           WHERE device_id = ? AND status = 'watching'`
        )
        .bind(deviceId)
        .first();

      const activeCount = Number(countRow?.cnt ?? 0);
      if (activeCount >= cfg.maxWatchesPerDevice) {
        return jsonResponse(
          {
            ok: false,
            error: `Thiết bị đã đạt giới hạn ${cfg.maxWatchesPerDevice} mục canh đang hoạt động. Hãy xóa bớt mục cũ trước khi thêm mới`
          },
          429,
          corsOrigin
        );
      }

      const watchId = generateWatchId(options.randomBytesFn);
      await db
        .prepare(
          `INSERT INTO san_watch (
             id, device_id, platform, item_key, source_url, item_title,
             target_price, status, created_at, updated_at, expires_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, 'watching', ?, ?, ?)`
        )
        .bind(
          watchId,
          deviceId,
          validated.data.platform,
          validated.data.item_key,
          validated.data.source_url,
          validated.data.item_title,
          validated.data.target_price,
          nowIso,
          nowIso,
          expiresIso
        )
        .run();

      return jsonResponse(
        {
          ok: true,
          updated: false,
          device_id: deviceId,
          device_id_created: generatedNewDevice,
          message: 'Đã lưu mục canh giá. Hệ thống sẽ ghi nhận khi giá live chạm mức bạn đặt',
          hint: shortLinkHint,
          watch: {
            id: watchId,
            platform: validated.data.platform,
            item_key: validated.data.item_key,
            source_url: validated.data.source_url,
            item_title: validated.data.item_title,
            target_price: validated.data.target_price,
            status: 'watching',
            created_at: nowIso,
            updated_at: nowIso,
            expires_at: expiresIso
          }
        },
        201,
        corsOrigin
      );
    }

    if (request.method === 'DELETE') {
      if (!isValidDeviceId(headerDeviceId)) {
        return jsonResponse(
          { ok: false, error: 'Thiếu hoặc sai mã thiết bị ẩn danh khi xóa mục canh' },
          400,
          corsOrigin
        );
      }

      let watchId = '';
      if (pathname.startsWith(`${WATCH_ROUTE_PREFIX}/`)) {
        try {
          watchId = decodeURIComponent(pathname.slice(WATCH_ROUTE_PREFIX.length + 1)).trim();
        } catch {
          watchId = '';
        }
      } else {
        watchId = url.searchParams.get('id')?.trim() || '';
      }

      if (!isValidWatchId(watchId)) {
        return jsonResponse(
          { ok: false, error: 'Mã mục canh cần xóa không hợp lệ' },
          400,
          corsOrigin
        );
      }

      const delRes = await db
        .prepare('DELETE FROM san_watch WHERE id = ? AND device_id = ?')
        .bind(watchId, headerDeviceId)
        .run();

      if (getAffectedChanges(delRes) === 0) {
        return jsonResponse(
          { ok: false, error: 'Không tìm thấy mục canh phù hợp với thiết bị này' },
          404,
          corsOrigin
        );
      }

      return jsonResponse(
        {
          ok: true,
          deleted_id: watchId,
          message: 'Đã xóa mục canh giá khỏi thiết bị này'
        },
        200,
        corsOrigin
      );
    }

    return jsonResponse({ ok: false, error: 'Phương thức yêu cầu không được hỗ trợ' }, 405, corsOrigin);
  } catch (err) {
    console.error('[san-watch-api] Lỗi xử lý D1:', err?.message || err);
    return jsonResponse(
      { ok: false, error: 'Hệ thống tạm thời gặp lỗi khi xử lý mục canh. Vui lòng thử lại sau' },
      500,
      corsOrigin
    );
  }
}

export default {
  async fetch(request, env) {
    return handleSanWatchRequest(request, env);
  }
};
